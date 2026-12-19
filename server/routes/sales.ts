import { Router } from 'express';
import { z } from 'zod';
import { type DB, all, get, run, now, audit } from '../db.ts';
import { atLeast } from '../auth.ts';
import { parse, notFound, forbidden, zId, zDate } from '../http.ts';
import { createSale, voidSale, getSale } from '../services/sales.ts';

const saleBody = z.object({
  customerId: z.number().int().positive().nullable().optional(),
  items: z
    .array(
      z.object({
        variantId: z.number().int().positive(),
        qty: z.number(),
        unitPrice: z.number().int().nonnegative().nullable().optional(),
        discount: z.number().int().nonnegative().nullable().optional(),
        returnOfItemId: z.number().int().positive().nullable().optional(),
        restock: z.boolean().nullable().optional(),
      }),
    )
    .min(1, 'the bill has no items'),
  billDiscount: z.number().int().nonnegative().nullable().optional(),
  payments: z
    .array(z.object({ method: z.enum(['cash', 'card', 'cheque', 'bank', 'credit_note']), amount: z.number().int().nonnegative(), reference: z.string().max(80).nullable().optional() }))
    .optional(),
  chargeToAccount: z.boolean().nullable().optional(),
  refundMethod: z.enum(['cash', 'credit_note', 'account']).nullable().optional(),
  note: z.string().max(300).nullable().optional(),
  approval: z.object({ username: z.string(), password: z.string() }).nullable().optional(),
});

export function salesRoutes(db: DB) {
  const r = Router();

  r.post('/sales', (req, res) => {
    res.json(createSale(db, req.user, parse(saleBody, req.body)));
  });

  r.get('/sales', (req, res) => {
    const q = parse(
      z.object({
        from: zDate.optional(),
        to: zDate.optional(),
        q: z.string().optional(),
        customerId: z.coerce.number().int().optional(),
        status: z.enum(['completed', 'void', 'all']).default('all'),
        limit: z.coerce.number().int().min(1).max(500).default(200),
      }),
      req.query,
    );
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (q.from) (where.push('s.at >= ?'), params.push(q.from));
    if (q.to) (where.push("s.at < date(?, '+1 day')"), params.push(q.to));
    if (q.q?.trim()) (where.push('(s.invoice_no LIKE ? OR c.name LIKE ? OR c.phone LIKE ?)'), params.push(...Array(3).fill(`%${q.q.trim()}%`)));
    if (q.customerId) (where.push('s.customer_id = ?'), params.push(q.customerId));
    if (q.status !== 'all') (where.push('s.status = ?'), params.push(q.status));
    // Cashiers only see their own bills from yesterday and today.
    if (!atLeast(req.user.role, 'manager')) (where.push("s.user_id = ? AND s.at >= date('now', 'localtime', '-1 day')"), params.push(req.user.id));
    res.json(
      all(
        db,
        `SELECT s.id, s.invoice_no, s.at, s.total, s.status, s.on_account, s.counter, u.full_name AS cashier, c.name AS customer_name,
                (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) AS lines,
                (SELECT GROUP_CONCAT(DISTINCT p.method) FROM payments p WHERE p.sale_id = s.id) AS methods
           FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id
           ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.id DESC LIMIT ?`,
        ...params, q.limit,
      ),
    );
  });

  r.get('/sales/by-invoice/:no', (req, res) => {
    const s = get(db, 'SELECT id FROM sales WHERE invoice_no = ? COLLATE NOCASE', String(req.params.no).trim());
    if (!s) throw notFound(`Bill ${req.params.no}`);
    res.json(getSale(db, s.id));
  });

  r.get('/sales/:id', (req, res) => {
    const s = getSale(db, parse(zId, req.params.id));
    if (!s) throw notFound('Bill');
    res.json(s);
  });

  r.post('/sales/:id/void', (req, res) => {
    const b = parse(z.object({ reason: z.string().trim().min(3, 'give a reason') }), req.body);
    res.json(voidSale(db, req.user, parse(zId, req.params.id), b.reason));
  });

  r.get('/credit-notes/:code', (req, res) => {
    const cn = get(
      db,
      `SELECT cn.*, s.invoice_no AS issued_invoice_no, c.name AS customer_name FROM credit_notes cn
         JOIN sales s ON s.id = cn.issued_sale_id LEFT JOIN customers c ON c.id = cn.customer_id WHERE cn.code = ? COLLATE NOCASE`,
      String(req.params.code).trim(),
    );
    if (!cn) throw notFound('Credit note');
    res.json(cn);
  });

  // ---------- held (parked) bills, stored on the server per counter ----------
  r.get('/held-bills', (req, res) => {
    res.json(all(db, 'SELECT h.*, u.full_name AS user_name FROM held_bills h JOIN users u ON u.id = h.user_id WHERE h.counter = ? ORDER BY h.id', req.user.counter));
  });
  r.post('/held-bills', (req, res) => {
    const b = parse(z.object({ label: z.string().max(60).nullable().optional(), data: z.any() }), req.body);
    const id = run(db, 'INSERT INTO held_bills(counter, user_id, at, label, data) VALUES (?, ?, ?, ?, ?)', req.user.counter, req.user.id, now(), b.label ?? null, JSON.stringify(b.data)).id;
    res.json({ id });
  });
  r.delete('/held-bills/:id', (req, res) => {
    const id = parse(zId, req.params.id);
    const h = get(db, 'SELECT * FROM held_bills WHERE id = ?', id);
    if (!h) throw notFound('Held bill');
    if (h.counter !== req.user.counter && !atLeast(req.user.role, 'manager')) throw forbidden();
    run(db, 'DELETE FROM held_bills WHERE id = ?', id);
    if (req.query.reason) audit(db, req.user.id, 'delete', 'held_bill', id, { reason: String(req.query.reason) });
    res.json({ ok: true });
  });

  return r;
}
