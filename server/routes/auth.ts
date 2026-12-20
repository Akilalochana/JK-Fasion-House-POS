import { Router } from 'express';
import { z } from 'zod';
import { type DB, get, run, audit, getSettings, setSetting, now } from '../db.ts';
import { createSession, verifyCredentials, hashPassword, authMiddleware, requireRole } from '../auth.ts';
import { HttpError, parse, bad, notFound, zId } from '../http.ts';

// Simple brute-force protection: 5 wrong passwords locks that username for 2 minutes.
const failures = new Map<string, { n: number; until: number }>();

export function authRoutes(db: DB) {
  const r = Router();

  r.post('/auth/login', (req, res) => {
    // Old bug B1: login crashed with NullPointerException on empty/unknown input. Everything is validated here.
    const body = parse(
      z.object({ username: z.string().trim().min(1, 'enter your username'), password: z.string().min(1, 'enter your password'), counter: z.string().trim().max(40).optional() }),
      req.body ?? {},
    );
    const key = body.username.toLowerCase();
    const f = failures.get(key);
    if (f && f.until > Date.now()) throw new HttpError(429, 'Too many wrong attempts. Wait 2 minutes and try again.');
    const u = verifyCredentials(db, body.username, body.password);
    if (!u) {
      const n = (f?.n ?? 0) + 1;
      failures.set(key, { n, until: n >= 5 ? Date.now() + 120_000 : 0 });
      audit(db, null, 'login_failed', 'user', null, { username: body.username });
      throw new HttpError(401, 'Wrong username or password');
    }
    failures.delete(key);
    const counter = body.counter || 'Counter 1';
    const token = createSession(db, u.id, counter);
    audit(db, u.id, 'login', 'user', u.id, { counter });
    res.json({ token, user: { id: u.id, username: u.username, full_name: u.full_name, role: u.role, counter, must_change_password: u.must_change_password } });
  });

  // Public: shop name/address for the login screen and window title.
  r.get('/shop', (_req, res) => {
    const s = getSettings(db);
    res.json({ name: s.shop_name, address: s.shop_address, phone: s.shop_phone });
  });

  r.use(authMiddleware(db));

  r.get('/auth/me', (req, res) => res.json({ user: req.user }));

  r.post('/auth/logout', (req, res) => {
    run(db, 'DELETE FROM sessions WHERE token = ?', (req.headers.authorization ?? '').slice(7));
    res.json({ ok: true });
  });

  r.post('/auth/change-password', (req, res) => {
    const b = parse(z.object({ current: z.string(), next: z.string().min(6, 'use at least 6 characters') }), req.body);
    if (!verifyCredentials(db, req.user.username, b.current)) throw bad('Current password is wrong');
    run(db, 'UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', hashPassword(b.next), req.user.id);
    audit(db, req.user.id, 'change_password', 'user', req.user.id);
    res.json({ ok: true });
  });

  // ---------- users (admin) ----------
  const userBody = z.object({
    username: z.string().trim().min(2).max(40),
    full_name: z.string().trim().min(1).max(100),
    role: z.enum(['admin', 'manager', 'cashier']),
    active: z.boolean().optional(),
    password: z.string().min(6, 'use at least 6 characters').optional(),
  });

  r.get('/users', requireRole('manager'), (_req, res) => {
    res.json(db.prepare('SELECT id, username, full_name, role, active, created_at FROM users ORDER BY active DESC, full_name').all());
  });

  r.post('/users', requireRole('admin'), (req, res) => {
    const b = parse(userBody, req.body);
    if (!b.password) throw bad('Set a password for the new user');
    const id = run(
      db,
      'INSERT INTO users(username, full_name, password_hash, role, must_change_password, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      b.username, b.full_name, hashPassword(b.password), b.role, now(),
    ).id;
    audit(db, req.user.id, 'create', 'user', id, { username: b.username, role: b.role });
    res.json({ id });
  });

  r.put('/users/:id', requireRole('admin'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(userBody, req.body);
    const u = get(db, 'SELECT * FROM users WHERE id = ?', id);
    if (!u) throw notFound('User');
    const active = b.active === false ? 0 : 1;
    if (u.role === 'admin' && (b.role !== 'admin' || !active)) {
      const admins = get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?", id)!.n;
      if (admins === 0) throw bad('There must be at least one active admin');
    }
    run(db, 'UPDATE users SET username = ?, full_name = ?, role = ?, active = ? WHERE id = ?', b.username, b.full_name, b.role, active, id);
    if (b.password) run(db, 'UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', hashPassword(b.password), id);
    if (!active) run(db, 'DELETE FROM sessions WHERE user_id = ?', id);
    audit(db, req.user.id, 'update', 'user', id, { username: b.username, role: b.role, active, passwordReset: !!b.password });
    res.json({ ok: true });
  });

  // ---------- settings ----------
  r.get('/settings', (_req, res) => res.json(getSettings(db)));

  const EDITABLE = [
    'shop_name', 'shop_address', 'shop_phone', 'receipt_footer', 'receipt_show_sinhala', 'receipt_auto_print', 'invoice_prefix',
    'grn_prefix', 'credit_note_prefix', 'cashier_max_discount_pct', 'allow_negative_stock', 'require_shift', 'return_days_limit',
    'backup_dir', 'label_columns', 'label_rows', 'label_show_price',
  ];
  r.put('/settings', requireRole('admin'), (req, res) => {
    const b = parse(z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])), req.body);
    const changed: Record<string, string> = {};
    for (const [k, v] of Object.entries(b)) {
      if (!EDITABLE.includes(k)) continue;
      const s = typeof v === 'boolean' ? (v ? '1' : '0') : String(v).trim();
      setSetting(db, k, s);
      changed[k] = s;
    }
    audit(db, req.user.id, 'update', 'settings', null, changed);
    res.json(getSettings(db));
  });

  return r;
}
