import os from 'node:os';
import { openDb, DATA_DIR } from './db.ts';
import { createApp, ensureAdmin } from './app.ts';
import { scheduleBackups } from './services/backup.ts';

const PORT = Number(process.env.PORT ?? 3080);
const db = openDb();
if (ensureAdmin(db)) {
  console.log('First run: created user "admin" with password "admin123" (you must change it at first login).');
}
scheduleBackups(db);

const app = createApp(db);
app.listen(PORT, '0.0.0.0', () => {
  console.log(`GeniusPOS Next is running. Data folder: ${DATA_DIR}`);
  console.log(`  This PC:        http://localhost:${PORT}`);
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const n of nets ?? []) if (n.family === 'IPv4' && !n.internal) console.log(`  Other counters: http://${n.address}:${PORT}`);
  }
});

const shutdown = () => {
  try {
    db.close();
  } finally {
    process.exit(0);
  }
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
