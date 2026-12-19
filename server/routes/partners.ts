import { Router } from 'express';
import { z } from 'zod';
import { type DB, all, get, run, now, audit, tx, today } from '../db.ts';
import { requireRole } from '../auth.ts';
import { parse, bad, notFound, zId, zOptText } from '../http.ts';
import { CUSTOMER_BALANCE_SQL, SUPPLIER_BALANCE_SQL, customerBalance, supplierBalance } from '../services/balances.ts';
import { findOpenShift } from '../services/sales.ts';
import { addSupplierPayment, createPurchase, createSupplierReturn, getPurchase, voidPurchase } from '../services/purchases.ts';

function withRunningBalance(rows: { at: string; debit: number; credit: number }[]) {
  rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  let bal = 0;
  return rows.map((r) => ({ ...r, balance: (bal += r.debit - r.credit) }));
}

const customerBody = z.object({
  code: zOptText,
  name: z.string().trim().min(1, 'enter the name').max(150),
  phone: zOptText,
  email: zOptText,
  address: zOptText,
  nic: zOptText,
  credit_limit: z.number().int().nonnegative().default(0),
  discount_pct: z.number().min(0).max(100).default(0),
  notes: zOptText,
  active: z.boolean().optional(),
});

const supplierBody = z.object({
  code: zOptText,
  name: z.string().trim().min(1, 'enter the name').max(150),
  phone: zOptText,
  email: zOptText,
  address: zOptText,
  credit_days: z.number().int().nonnegative().default(0),
  credit_limit: z.number().int().nonnegative().default(0),
  notes: zOptText,
  active: z.boolean().optional(),
});

const payBody = z.object({
  amount: z.number().int().positive('amount must be more than 0'),
  method: z.enum(['cash', 'card', 'cheque', 'bank']),
  reference: zOptText,
  bank: zOptText,
  chequeDate: z.string().optional().nullable(),
  fromDrawer: z.boolean().optional().nullable(),
  note: zOptText,
});

export function partnerRoutes(db: DB) {
  const r = Router();

  // ================= customers =================
  r.get('/customers', (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const owing = req.query.owing === '1';
    const rows = all(
      db,
      `SELECT * FROM (SELECT c.*, ${CUSTOMER_BALANCE_SQL} AS balance FROM customers c
         WHERE (? = '' OR c.name LIKE ? OR c.phone LIKE ? OR c.code LIKE ? OR c.nic LIKE ?) AND (c.active = 1 OR ? = '1'))
        ${owing ? 'WHERE balance <> 0' : ''} ORDER BY name LIMIT 300`,
      q, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, String(req.query.all ?? ''),
    );
    res.json(rows);
  });

  r.get('/customers/:id', (req, res) => {
    const id = parse(zId, req.params.id);
    const c = get(db, `SELECT c.*, ${CUSTOMER_BALANCE_SQL} AS balance FROM customers c WHERE c.id = ?`, id);
    if (!c) throw notFound('Customer');
    const entries: { at: string; type: string; ref: string; id: number | null; debit: number; credit: number }[] = [];
    if (c.opening_balance) entries.push({ at: c.created_at, type: 'opening', ref: 'Opening balance', id: null, debit: Math.max(0, c.opening_balance), credit: Math.max(0, -c.opening_balance) });
    for (const s of all(db, "SELECT id, at, invoice_no, on_account FROM sales WHERE customer_id = ? AND status = 'completed' AND on_account <> 0", id)) {
      entries.push({ at: s.at, type: 'sale', ref: `Bill ${s.invoice_no}`, id: s.id, debit: Math.max(0, s.on_account), credit: Math.max(0, -s.on_account) });
    }
    for (const p of all(db, "SELECT * FROM customer_payments WHERE customer_id = ? AND status = 'ok'", id)) {
      entries.push({ at: p.at, type: 'payment', ref: `Payment (${p.method}${p.reference ? ' ' + p.reference : ''})`, id: p.id, debit: 0, credit: p.amount });
    }
    const recentSales = all(db, "SELECT id, invoice_no, at, total, status FROM sales WHERE customer_id = ? ORDER BY id DESC LIMIT 20", id);
    res.json({ ...c, statement: withRunningBalance(entries), recentSales });
  });

  r.post('/customers', (req, res) => {
    const b = parse(customerBody, req.body);
    const id = run(
      db,
      `INSERT INTO customers(code, name, phone, email, address, nic, credit_limit, discount_pct, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      b.code, b.name, b.phone, b.email, b.address, b.nic,
      req.user.role === 'cashier' ? 0 : b.credit_limit, req.user.role === 'cashier' ? 0 : b.discount_pct, b.notes, now(),
    ).id;
    audit(db, req.user.id, 'create', 'customer', id, { name: b.name });
    res.json(get(db, 'SELECT * FROM customers WHERE id = ?', id));
  });

  r.put('/customers/:id', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(customerBody, req.body);
    const old = get(db, 'SELECT * FROM customers WHERE id = ?', id);
    if (!old) throw notFound('Customer');
    run(
      db,
      `UPDATE customers SET code = ?, name = ?, phone = ?, email = ?, address = ?, nic = ?, credit_limit = ?, discount_pct = ?, notes = ?, active = ? WHERE id = ?`,
      b.code, b.name, b.phone, b.email, b.address, b.nic, b.credit_limit, b.discount_pct, b.notes, b.active === false ? 0 : 1, id,
    );
    audit(db, req.user.id, 'update', 'customer', id, { name: b.name, credit_limit: [old.credit_limit, b.credit_limit] });
    res.json({ ok: true });
  });

  r.post('/customers/:id/payments', (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(payBody, req.body);
    if (b.method === 'cheque' && !b.reference) throw bad('Enter the cheque number');
    const out = tx(db, () => {
      if (!get(db, 'SELECT id FROM customers WHERE id = ?', id)) throw notFound('Customer');
      const shift = findOpenShift(db, req.user.counter);
      if (b.method === 'cash' && !shift) throw bad('Open a shift on this counter to receive cash');
      const balanceBefore = customerBalance(db, id);
      const pid = run(
        db,
        `INSERT INTO customer_payments(customer_id, at, amount, method, reference, bank, cheque_date, user_id, shift_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, now(), b.amount, b.method, b.reference, b.bank, b.method === 'cheque' ? b.chequeDate || today() : null, req.user.id, shift?.id ?? null, b.note,
      ).id;
      audit(db, req.user.id, 'create', 'customer_payment', pid, { customerId: id, amount: b.amount });
      return { id: pid, balanceBefore, balanceAfter: customerBalance(db, id) };
    });
    res.json(out);
  });

  r.post('/customer-payments/:id/void', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ reason: z.string().trim().min(3) }), req.body);
    const p = get(db, "SELECT * FROM customer_payments WHERE id = ? AND status = 'ok'", id);
    if (!p) throw notFound('Payment');
    run(db, "UPDATE customer_payments SET status = 'void' WHERE id = ?", id);
    audit(db, req.user.id, 'void', 'customer_payment', id, { amount: p.amount, reason: b.reason });
    res.json({ ok: true });
  });

  // ================= suppliers =================
  r.get('/suppliers', (req, res) => {
    const q = String(req.query.q ?? '').trim();
    res.json(
      all(
        db,
        `SELECT sp.*, ${SUPPLIER_BALANCE_SQL} AS balance FROM suppliers sp
          WHERE (? = '' OR sp.name LIKE ? OR sp.phone LIKE ? OR sp.code LIKE ?) AND (sp.active = 1 OR ? = '1') ORDER BY sp.name`,
        q, `%${q}%`, `%${q}%`, `%${q}%`, String(req.query.all ?? ''),
      ),
    );
  });

  r.get('/suppliers/:id', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const sp = get(db, `SELECT sp.*, ${SUPPLIER_BALANCE_SQL} AS balance FROM suppliers sp WHERE sp.id = ?`, id);
    if (!sp) throw notFound('Supplier');
    // For suppliers, "debit" = we owe more (GRN), "credit" = we paid / returned.
    const entries: { at: string; type: string; ref: string; id: number | null; debit: number; credit: number }[] = [];
    if (sp.opening_balance) entries.push({ at: sp.created_at, type: 'opening', ref: 'Opening balance', id: null, debit: Math.max(0, sp.opening_balance), credit: Math.max(0, -sp.opening_balance) });
    for (const p of all(db, "SELECT id, at, date, grn_no, supplier_invoice_no, total FROM purchases WHERE supplier_id = ? AND status = 'completed'", id)) {
      entries.push({ at: p.date + p.at.slice(10), type: 'purchase', ref: `${p.grn_no}${p.supplier_invoice_no ? ' (inv ' + p.supplier_invoice_no + ')' : ''}`, id: p.id, debit: p.total, credit: 0 });
    }
    for (const p of all(db, "SELECT * FROM supplier_payments WHERE supplier_id = ? AND status = 'ok' AND COALESCE(cheque_status, '') <> 'bounced'", id)) {
      entries.push({ at: p.at, type: 'payment', ref: `Payment ${p.method}${p.reference ? ' #' + p.reference : ''}${p.cheque_status === 'pending' ? ' (cheque pending)' : ''}`, id: p.id, debit: 0, credit: p.amount });
    }
    for (const x of all(db, 'SELECT * FROM supplier_returns WHERE supplier_id = ?', id)) {
      entries.push({ at: x.at, type: 'return', ref: `Return #${x.id}`, id: x.id, debit: 0, credit: x.total });
    }
    res.json({ ...sp, statement: withRunningBalance(entries) });
  });

  r.post('/suppliers', requireRole('manager'), (req, res) => {
    const b = parse(supplierBody, req.body);
    const id = run(
      db,
      'INSERT INTO suppliers(code, name, phone, email, address, credit_days, credit_limit, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      b.code, b.name, b.phone, b.email, b.address, b.credit_days, b.credit_limit, b.notes, now(),
    ).id;
    audit(db, req.user.id, 'create', 'supplier', id, { name: b.name });
    res.json(get(db, 'SELECT * FROM suppliers WHERE id = ?', id));
  });

  r.put('/suppliers/:id', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(supplierBody, req.body);
    if (!get(db, 'SELECT id FROM suppliers WHERE id = ?', id)) throw notFound('Supplier');
    run(
      db,
      'UPDATE suppliers SET code = ?, name = ?, phone = ?, email = ?, address = ?, credit_days = ?, credit_limit = ?, notes = ?, active = ? WHERE id = ?',
      b.code, b.name, b.phone, b.email, b.address, b.credit_days, b.credit_limit, b.notes, b.active === false ? 0 : 1, id,
    );
    audit(db, req.user.id, 'update', 'supplier', id, { name: b.name });
    res.json({ ok: true });
  });

  r.post('/suppliers/:id/payments', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(payBody.extend({ method: z.enum(['cash', 'cheque', 'bank']), purchaseId: z.number().int().positive().optional().nullable() }), req.body);
    const out = tx(db, () => {
      if (!get(db, 'SELECT id FROM suppliers WHERE id = ?', id)) throw notFound('Supplier');
      const pid = addSupplierPayment(db, req.user, id, b, b.purchaseId ?? null);
      return { id: pid, balance: supplierBalance(db, id) };
    });
    res.json(out);
  });

  r.post('/supplier-payments/:id/void', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ reason: z.string().trim().min(3) }), req.body);
    const p = get(db, "SELECT * FROM supplier_payments WHERE id = ? AND status = 'ok'", id);
    if (!p) throw notFound('Payment');
    run(db, "UPDATE supplier_payments SET status = 'void' WHERE id = ?", id);
    audit(db, req.user.id, 'void', 'supplier_payment', id, { amount: p.amount, reason: b.reason });
    res.json({ ok: true });
  });

  r.post('/supplier-payments/:id/cheque-status', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ status: z.enum(['pending', 'cleared', 'bounced']) }), req.body);
    const p = get(db, "SELECT * FROM supplier_payments WHERE id = ? AND method = 'cheque'", id);
    if (!p) throw notFound('Cheque');
    run(db, 'UPDATE supplier_payments SET cheque_status = ? WHERE id = ?', b.status, id);
    audit(db, req.user.id, 'cheque_status', 'supplier_payment', id, { from: p.cheque_status, to: b.status });
    res.json({ ok: true });
  });

  // ================= purchases (GRN) =================
  const purchaseBody = z.object({
    supplierId: z.number().int().positive(),
    supplierInvoiceNo: zOptText,
    date: z.string().optional().nullable(),
    items: z.array(z.object({ variantId: z.number().int().positive(), qty: z.number().positive(), unitCost: z.number().int().nonnegative(), sellPrice: z.number().int().nonnegative().optional().nullable() })).min(1),
    discount: z.number().int().nonnegative().optional().nullable(),
    note: zOptText,
    payment: payBody.extend({ method: z.enum(['cash', 'cheque', 'bank']) }).optional().nullable(),
  });

  r.get('/purchases', requireRole('manager'), (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const supplierId = req.query.supplierId ? Number(req.query.supplierId) : 0;
    res.json(
      all(
        db,
        `SELECT pu.id, pu.grn_no, pu.date, pu.supplier_invoice_no, pu.total, pu.status, s.name AS supplier_name,
                (SELECT COUNT(*) FROM purchase_items WHERE purchase_id = pu.id) AS lines,
                COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE purchase_id = pu.id AND status = 'ok'), 0) AS paid
           FROM purchases pu JOIN suppliers s ON s.id = pu.supplier_id
          WHERE (? = '' OR pu.grn_no LIKE ? OR pu.supplier_invoice_no LIKE ? OR s.name LIKE ?) AND (? = 0 OR pu.supplier_id = ?)
          ORDER BY pu.id DESC LIMIT 300`,
        q, `%${q}%`, `%${q}%`, `%${q}%`, supplierId, supplierId,
      ),
    );
  });
  r.get('/purchases/:id', requireRole('manager'), (req, res) => {
    const p = getPurchase(db, parse(zId, req.params.id));
    if (!p) throw notFound('GRN');
    res.json(p);
  });
  r.post('/purchases', requireRole('manager'), (req, res) => res.json(createPurchase(db, req.user, parse(purchaseBody, req.body))));
  r.post('/purchases/:id/void', requireRole('manager'), (req, res) => {
    const b = parse(z.object({ reason: z.string().trim().min(3, 'give a reason') }), req.body);
    res.json(voidPurchase(db, req.user, parse(zId, req.params.id), b.reason));
  });

  r.get('/supplier-returns', requireRole('manager'), (_req, res) => {
    res.json(all(db, 'SELECT r.*, s.name AS supplier_name, u.full_name AS user_name FROM supplier_returns r JOIN suppliers s ON s.id = r.supplier_id JOIN users u ON u.id = r.user_id ORDER BY r.id DESC LIMIT 200'));
  });
  r.post('/supplier-returns', requireRole('manager'), (req, res) => {
    const b = parse(
      z.object({
        supplierId: z.number().int().positive(),
        items: z.array(z.object({ variantId: z.number().int().positive(), qty: z.number().positive(), unitCost: z.number().int().nonnegative().optional().nullable() })).min(1),
        note: zOptText,
      }),
      req.body,
    );
    res.json(createSupplierReturn(db, req.user, b));
  });

  return r;
}
