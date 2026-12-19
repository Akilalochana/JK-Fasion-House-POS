import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { type DB, get, run, now } from './db.ts';
import { hashPassword } from './auth.ts';
import { errorHandler } from './http.ts';
import { authRoutes } from './routes/auth.ts';
import { productRoutes } from './routes/products.ts';
import { salesRoutes } from './routes/sales.ts';
import { partnerRoutes } from './routes/partners.ts';
import { operationRoutes } from './routes/operations.ts';
import { reportRoutes } from './routes/reports.ts';

/** First run: create an admin account (password must be changed at first login). */
export function ensureAdmin(db: DB) {
  if (get(db, 'SELECT id FROM users LIMIT 1')) return false;
  run(
    db,
    "INSERT INTO users(username, full_name, password_hash, role, must_change_password, created_at) VALUES ('admin', 'Administrator', ?, 'admin', 1, ?)",
    hashPassword('admin123'),
    now(),
  );
  return true;
}

export function createApp(db: DB) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  const api = express.Router();
  api.get('/health', (_req, res) => res.json({ ok: true, time: now() }));
  api.use(authRoutes(db)); // login is public; everything registered after this needs a session
  api.use(productRoutes(db));
  api.use(salesRoutes(db));
  api.use(partnerRoutes(db));
  api.use(operationRoutes(db));
  api.use(reportRoutes(db));
  api.use((_req, res) => res.status(404).json({ error: 'Unknown API endpoint' }));
  app.use('/api', api);

  const web = path.resolve(import.meta.dirname, '..', 'dist', 'client');
  if (fs.existsSync(web)) {
    app.use(express.static(web, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(web, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
