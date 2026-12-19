import fs from 'node:fs';
import path from 'node:path';
import { type DB, DATA_DIR, getSetting } from '../db.ts';

const KEEP = 60;

export function backupDir(db: DB) {
  const custom = getSetting(db, 'backup_dir').trim();
  return custom || path.join(DATA_DIR, 'backups');
}

/** Consistent online copy of the whole database (VACUUM INTO). Keeps the newest 60 copies. */
export function backupNow(db: DB, tag = 'auto'): string {
  const dir = backupDir(db);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const file = path.join(dir, `pos-${stamp}-${tag}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = listBackups(db).slice(KEEP);
  for (const f of old) fs.rmSync(path.join(dir, f.name), { force: true });
  return file;
}

export function listBackups(db: DB) {
  const dir = backupDir(db);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^pos-.*\.db$/.test(f))
    .map((name) => {
      const st = fs.statSync(path.join(dir, name));
      return { name, size: st.size, at: st.mtime.toISOString() };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}

/** Backup at start-up and then every 4 hours while the server runs. */
export function scheduleBackups(db: DB) {
  const doit = () => {
    try {
      backupNow(db, 'auto');
    } catch (e) {
      console.error('Automatic backup failed:', e);
    }
  };
  setTimeout(doit, 10_000);
  setInterval(doit, 4 * 3600_000).unref();
}
