import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { SCHEMA } from './schema.ts';

export type DB = DatabaseSync;
export type Row = Record<string, any>;
type Param = string | number | bigint | null | Uint8Array;

export const DATA_DIR = process.env.POS_DATA_DIR ?? path.resolve(import.meta.dirname, '..', 'data');

export function openDb(file = path.join(DATA_DIR, 'pos.db')): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  seedDefaults(db);
  return db;
}

const DEFAULT_SETTINGS: Record<string, string> = {
  shop_name: 'JK Fashion House',
  shop_address: '',
  shop_phone: '',
  receipt_footer: 'Thank you! Come again.',
  receipt_show_sinhala: '0',
  receipt_auto_print: '1',
  invoice_prefix: 'INV',
  next_invoice_no: '1',
  grn_prefix: 'GRN',
  next_grn_no: '1',
  next_sku: '100001',
  credit_note_prefix: 'CN',
  next_credit_note_no: '1',
  cashier_max_discount_pct: '10',
  allow_negative_stock: '1',
  require_shift: '1',
  return_days_limit: '30',
  backup_dir: '',
  label_columns: '4',
  label_rows: '10',
  label_show_price: '1',
};

function seedDefaults(db: DB) {
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
}

// ---------- query helpers ----------
export function all<T = Row>(db: DB, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
export function get<T = Row>(db: DB, sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
export function run(db: DB, sql: string, ...params: Param[]) {
  const r = db.prepare(sql).run(...params);
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
}

/** Runs fn inside a write transaction. node:sqlite is synchronous, so nothing interleaves. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// ---------- settings ----------
export function getSettings(db: DB): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of all<{ key: string; value: string }>(db, 'SELECT key, value FROM settings')) out[r.key] = r.value;
  return out;
}
export function getSetting(db: DB, key: string): string {
  return get<{ value: string }>(db, 'SELECT value FROM settings WHERE key = ?', key)?.value ?? DEFAULT_SETTINGS[key] ?? '';
}
export function setSetting(db: DB, key: string, value: string) {
  run(db, 'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

/** Atomically takes the next number from a counter setting. Call inside tx(). */
export function nextNumber(db: DB, key: string): number {
  const n = Number(getSetting(db, key)) || 1;
  setSetting(db, key, String(n + 1));
  return n;
}

// ---------- time (shop local time, so date-range reports match the shop's day) ----------
const pad = (n: number) => String(n).padStart(2, '0');
export function now(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function today(d = new Date()): string {
  return now(d).slice(0, 10);
}

export function audit(db: DB, userId: number | null, action: string, entity?: string | null, entityId?: number | null, details?: unknown) {
  run(
    db,
    'INSERT INTO audit_log(at, user_id, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    now(),
    userId,
    action,
    entity ?? null,
    entityId ?? null,
    details === undefined ? null : JSON.stringify(details),
  );
}
