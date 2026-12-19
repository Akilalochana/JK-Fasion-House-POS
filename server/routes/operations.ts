import { Router } from 'express';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { type DB, all, get, run, now, today, audit } from '../db.ts';
import { requireRole } from '../auth.ts';
import { parse, bad, notFound, zId, zDate, zOptText } from '../http.ts';
import { openShift, closeShift, shiftSummary, DENOMINATIONS } from '../services/shifts.ts';
import { findOpenShift } from '../services/sales.ts';
import { backupNow, listBackups, backupDir } from '../services/backup.ts';

export function operationRoutes(db: DB) {
  const r = Router();

  // ================= shifts / day end =================
  r.get('/shifts/current', (req, res) => {
    const sh = findOpenShift(db, req.user.counter);
    res.json({ counter: req.user.counter, denominations: DENOMINATIONS, summary: sh ? shiftSummary(db, sh.id) : null });
  });
  r.post('/shifts/open', (req, res) => {
    const b = parse(z.object({ openingFloat: z.number().int().nonnegative() }), req.body);
    res.json(openShift(db, req.user, b.openingFloat));
  });
  r.post('/shifts/close', (req, res) => {
    const b = parse(z.object({ denominations: z.record(z.string(), z.number().int().nonnegative()), note: zOptText }), req.body);
    const out = closeShift(db, req.user, b);
    try {
      backupNow(db, 'shift-close');
    } catch (e) {
      console.error('Backup after shift close failed', e);
    }
    res.json(out);
  });
  r.get('/shifts', requireRole('manager'), (_req, res) => {
    res.json(
      all(
        db,
        `SELECT sh.*, u.full_name AS opened_by_name, cu.full_name AS closed_by_name,
                (SELECT COALESCE(SUM(total), 0) FROM sales WHERE shift_id = sh.id AND status = 'completed') AS net_sales
           FROM shifts sh JOIN users u ON u.id = sh.user_id LEFT JOIN users cu ON cu.id = sh.closed_by ORDER BY sh.id DESC LIMIT 200`,
      ),
    );
  });
  r.get('/shifts/:id', (req, res) => res.json(shiftSummary(db, parse(zId, req.params.id))));

  // ================= expenses =================
  r.get('/expenses', requireRole('manager'), (req, res) => {
    const q = parse(z.object({ from: zDate.default(today().slice(0, 8) + '01'), to: zDate.default(today()) }), req.query);
    res.json(
      all(
        db,
        `SELECT e.*, u.full_name AS user_name FROM expenses e JOIN users u ON u.id = e.user_id
          WHERE e.date BETWEEN ? AND ? ORDER BY e.date DESC, e.id DESC`,
        q.from, q.to,
      ),
    );
  });
  r.get('/expenses/categories', (_req, res) => {
    const used = all<{ category: string }>(db, 'SELECT DISTINCT category FROM expenses ORDER BY category').map((r) => r.category);
    res.json([...new Set(['Rent', 'Electricity', 'Water', 'Salaries', 'Transport', 'Tea / Meals', 'Repairs', 'Stationery', 'Other', ...used])]);
  });
  r.post('/expenses', (req, res) => {
    const b = parse(
      z.object({
        date: zDate.optional(),
        category: z.string().trim().min(1).max(60),
        description: zOptText,
        amount: z.number().int().positive('amount must be more than 0'),
        method: z.enum(['cash', 'card', 'cheque', 'bank']),
        fromDrawer: z.boolean().default(true),
      }),
      req.body,
    );
    const fromDrawer = b.method === 'cash' && b.fromDrawer ? 1 : 0;
    const shift = fromDrawer ? findOpenShift(db, req.user.counter) : undefined;
    if (fromDrawer && !shift) throw bad('No open shift on this counter to take cash from');
    const id = run(
      db,
      'INSERT INTO expenses(date, at, category, description, amount, method, from_drawer, shift_id, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      b.date ?? today(), now(), b.category, b.description, b.amount, b.method, fromDrawer, shift?.id ?? null, req.user.id,
    ).id;
    audit(db, req.user.id, 'create', 'expense', id, { amount: b.amount, category: b.category });
    res.json({ id });
  });
  r.post('/expenses/:id/void', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ reason: z.string().trim().min(3) }), req.body);
    if (!get(db, "SELECT id FROM expenses WHERE id = ? AND status = 'ok'", id)) throw notFound('Expense');
    run(db, "UPDATE expenses SET status = 'void' WHERE id = ?", id);
    audit(db, req.user.id, 'void', 'expense', id, { reason: b.reason });
    res.json({ ok: true });
  });

  // ================= audit log =================
  r.get('/audit', requireRole('admin'), (req, res) => {
    const q = parse(z.object({ from: zDate.optional(), to: zDate.optional(), action: z.string().optional(), userId: z.coerce.number().int().optional() }), req.query);
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (q.from) (where.push('a.at >= ?'), params.push(q.from));
    if (q.to) (where.push("a.at < date(?, '+1 day')"), params.push(q.to));
    if (q.action) (where.push('a.action = ?'), params.push(q.action));
    if (q.userId) (where.push('a.user_id = ?'), params.push(q.userId));
    res.json(
      all(
        db,
        `SELECT a.*, u.full_name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT 1000`,
        ...params,
      ),
    );
  });

  // ================= backups =================
  r.get('/backups', requireRole('admin'), (_req, res) => res.json({ dir: backupDir(db), files: listBackups(db) }));
  r.post('/backups', requireRole('admin'), (req, res) => {
    const file = backupNow(db, 'manual');
    audit(db, req.user.id, 'backup', null, null, { file });
    res.json({ file: path.basename(file) });
  });
  r.get('/backups/:name', requireRole('admin'), (req, res) => {
    const name = path.basename(String(req.params.name));
    const full = path.join(backupDir(db), name);
    if (!name.endsWith('.db') || !fs.existsSync(full)) throw notFound('Backup');
    res.download(full);
  });

  return r;
}
