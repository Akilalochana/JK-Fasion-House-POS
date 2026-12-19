import { type DB, type Row, all, get, run, now, getSetting, nextNumber, audit, tx } from '../db.ts';
import { type AuthUser, requireApproval, atLeast } from '../auth.ts';
import { bad, notFound, forbidden } from '../http.ts';
import { moveStock } from './stock.ts';
import { customerBalance } from './balances.ts';

export type PayMethod = 'cash' | 'card' | 'cheque' | 'bank' | 'credit_note';

export interface SaleInput {
  customerId?: number | null;
  items: { variantId: number; qty: number; unitPrice?: number | null; discount?: number | null; returnOfItemId?: number | null; restock?: boolean | null }[];
  billDiscount?: number | null;
  payments?: { method: PayMethod; amount: number; reference?: string | null }[];
  chargeToAccount?: boolean | null;
  refundMethod?: 'cash' | 'credit_note' | 'account' | null;
  note?: string | null;
  approval?: { username: string; password: string } | null;
}

const EPS = 1e-9;

export function findOpenShift(db: DB, counter: string) {
  return get(db, "SELECT * FROM shifts WHERE counter = ? AND status = 'open'", counter);
}

/** Qty of an original sale line already returned on other (completed) bills. */
export function returnedQty(db: DB, saleItemId: number): number {
  return (
    get<{ q: number }>(
      db,
      `SELECT COALESCE(-SUM(si.qty), 0) AS q FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE si.return_of_item_id = ? AND s.status = 'completed'`,
      saleItemId,
    )?.q ?? 0
  );
}

/** What one unit of an original sale line is worth when refunded: line total less its share of the bill discount. */
export function refundUnitPrice(db: DB, saleItemId: number): number {
  const it = get(db, 'SELECT * FROM sale_items WHERE id = ?', saleItemId)!;
  const s = get(db, 'SELECT bill_discount FROM sales WHERE id = ?', it.sale_id)!;
  const base = get<{ b: number }>(db, 'SELECT COALESCE(SUM(line_total), 0) AS b FROM sale_items WHERE sale_id = ? AND qty > 0', it.sale_id)!.b;
  const share = base > 0 ? (s.bill_discount * it.line_total) / base : 0;
  return Math.round((it.line_total - share) / it.qty);
}

export function createSale(db: DB, user: AuthUser, input: SaleInput) {
  return tx(db, () => {
    if (!input.items?.length) throw bad('The bill has no items');
    const cashierMax = Number(getSetting(db, 'cashier_max_discount_pct')) || 0;
    const returnDays = Number(getSetting(db, 'return_days_limit')) || 0;
    const reasons: string[] = [];

    // ---- shift ----
    const shift = findOpenShift(db, user.counter);
    if (!shift && getSetting(db, 'require_shift') === '1') {
      throw bad(`No open shift on ${user.counter}. Start the day (open shift) first.`, 'NO_SHIFT');
    }

    // ---- customer ----
    const customer = input.customerId ? get(db, 'SELECT * FROM customers WHERE id = ? AND active = 1', input.customerId) : undefined;
    if (input.customerId && !customer) throw notFound('Customer');

    // ---- lines ----
    const lines = input.items.map((li, idx) => {
      const n = idx + 1;
      if (!Number.isFinite(li.qty) || Math.abs(li.qty) < EPS) throw bad(`Line ${n}: quantity cannot be zero`);
      const v = get(
        db,
        `SELECT v.*, p.name, p.name_si, p.max_discount_pct, p.active AS p_active
           FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?`,
        li.variantId,
      );
      if (!v) throw bad(`Line ${n}: item not found`);
      const desc = [v.name, v.size, v.color].filter(Boolean).join(' / ');

      if (li.qty > 0) {
        if (li.returnOfItemId) throw bad(`Line ${n}: a returned item must have a negative quantity`);
        if (!v.active || !v.p_active) throw bad(`Line ${n}: ${desc} is inactive and cannot be sold`);
        const unitPrice = li.unitPrice ?? v.sell_price;
        if (!Number.isInteger(unitPrice) || unitPrice < 0) throw bad(`Line ${n}: invalid price`);
        if (unitPrice !== v.sell_price) reasons.push(`price of ${desc} changed`);
        const gross = Math.round(li.qty * unitPrice);
        const discount = li.discount ?? 0;
        if (!Number.isInteger(discount) || discount < 0 || discount > gross) throw bad(`Line ${n}: discount must be between 0 and the line amount`);
        const limit = v.max_discount_pct ?? cashierMax;
        if (gross > 0 && (discount / gross) * 100 > limit + EPS) reasons.push(`discount on ${desc} is over ${limit}%`);
        return { v, desc, qty: li.qty, unitPrice, discount, lineTotal: gross - discount, unitCost: v.cost_price, returnOf: null as number | null, restock: 1 };
      }

      // ---- return line (negative qty) ----
      const qtyBack = -li.qty;
      const restock = li.restock === false ? 0 : 1;
      if (li.returnOfItemId) {
        const orig = get(
          db,
          `SELECT si.*, s.status, s.at AS sale_at, s.invoice_no FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE si.id = ?`,
          li.returnOfItemId,
        );
        if (!orig || orig.status !== 'completed') throw bad(`Line ${n}: original bill line not found or voided`);
        if (orig.qty <= 0) throw bad(`Line ${n}: that line is itself a return`);
        if (orig.variant_id !== v.id) throw bad(`Line ${n}: item does not match the original bill`);
        const left = orig.qty - returnedQty(db, orig.id);
        if (qtyBack > left + EPS) throw bad(`Line ${n}: only ${left} of ${desc} can still be returned from ${orig.invoice_no}`);
        if (returnDays > 0) {
          const days = (Date.now() - new Date(orig.sale_at.replace(' ', 'T')).getTime()) / 86_400_000;
          if (days > returnDays) reasons.push(`return of ${desc} is after ${returnDays} days`);
        }
        const unitPrice = refundUnitPrice(db, orig.id);
        return { v, desc, qty: li.qty, unitPrice, discount: 0, lineTotal: Math.round(li.qty * unitPrice), unitCost: orig.unit_cost, returnOf: orig.id as number | null, restock };
      }
      reasons.push(`return of ${desc} without a receipt`);
      const unitPrice = li.unitPrice ?? v.sell_price;
      if (!Number.isInteger(unitPrice) || unitPrice < 0) throw bad(`Line ${n}: invalid price`);
      return { v, desc, qty: li.qty, unitPrice, discount: 0, lineTotal: Math.round(li.qty * unitPrice), unitCost: v.cost_price, returnOf: null as number | null, restock };
    });

    // ---- totals ----
    const subtotal = lines.reduce((a, l) => a + l.lineTotal, 0);
    const lineDiscount = lines.reduce((a, l) => a + l.discount, 0);
    const salesBase = lines.filter((l) => l.qty > 0).reduce((a, l) => a + l.lineTotal, 0);
    const billDiscount = input.billDiscount ?? 0;
    if (!Number.isInteger(billDiscount) || billDiscount < 0 || billDiscount > salesBase) throw bad('Bill discount must be between 0 and the value of items sold');
    const allowedBillPct = Math.max(cashierMax, customer?.discount_pct ?? 0);
    if (salesBase > 0 && (billDiscount / salesBase) * 100 > allowedBillPct + EPS) reasons.push(`bill discount is over ${allowedBillPct}%`);
    const total = subtotal - billDiscount;

    // ---- payments ----
    const pays = (input.payments ?? []).filter((p) => p.amount !== 0);
    for (const p of pays) {
      if (!Number.isInteger(p.amount) || p.amount < 0) throw bad('Payment amounts must be positive');
      if (!['cash', 'card', 'cheque', 'bank', 'credit_note'].includes(p.method)) throw bad('Unknown payment method');
    }
    const tendered = pays.reduce((a, p) => a + p.amount, 0);
    const cashIn = pays.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amount, 0);
    let change = 0;
    let onAccount = 0;
    const payRows: { method: PayMethod; amount: number; reference: string | null; creditNoteId: number | null }[] = [];
    let issueCreditNote = 0;

    if (total >= 0) {
      const nonCash = tendered - cashIn;
      if (nonCash > total) throw bad('Card / cheque / bank / credit note amounts cannot be more than the bill total');
      change = Math.max(0, tendered - total);
      const short = Math.max(0, total - tendered);
      if (short > 0) {
        if (!input.chargeToAccount) throw bad(`Payment is short by ${(short / 100).toFixed(2)}`, 'SHORT_PAYMENT');
        if (!customer) throw bad('Select a customer to put the balance on credit');
        const bal = customerBalance(db, customer.id);
        if (bal + short > customer.credit_limit) reasons.push(`customer credit limit (${(customer.credit_limit / 100).toFixed(2)}) exceeded`);
        onAccount = short;
      }
      for (const p of pays) {
        if (p.method === 'cash') continue;
        let creditNoteId: number | null = null;
        if (p.method === 'credit_note') {
          const cn = get(db, "SELECT * FROM credit_notes WHERE code = ? COLLATE NOCASE AND status = 'active'", (p.reference ?? '').trim());
          if (!cn) throw bad(`Credit note ${p.reference ?? ''} not found or already used`);
          if (cn.balance < p.amount) throw bad(`Credit note ${cn.code} has only ${(cn.balance / 100).toFixed(2)} left`);
          const left = cn.balance - p.amount;
          run(db, 'UPDATE credit_notes SET balance = ?, status = ? WHERE id = ?', left, left === 0 ? 'used' : 'active', cn.id);
          creditNoteId = cn.id;
        }
        payRows.push({ method: p.method, amount: p.amount, reference: p.reference?.trim() || null, creditNoteId });
      }
      if (cashIn - change !== 0) payRows.unshift({ method: 'cash', amount: cashIn - change, reference: null, creditNoteId: null });
    } else {
      // Net refund to the customer
      if (pays.length) throw bad('This bill is a refund; do not enter payments');
      const refund = -total;
      const how = input.refundMethod ?? 'cash';
      if (how === 'cash') payRows.push({ method: 'cash', amount: -refund, reference: 'refund', creditNoteId: null });
      else if (how === 'credit_note') issueCreditNote = refund;
      else if (how === 'account') {
        if (!customer) throw bad('Select a customer to credit their account');
        onAccount = -refund;
      } else throw bad('Unknown refund method');
    }

    // ---- approval (manager password if a cashier went over limits) ----
    const approvedBy = reasons.length ? requireApproval(db, user, input.approval, reasons.join('; ')) : null;

    // ---- write ----
    const at = now();
    const invoiceNo = `${getSetting(db, 'invoice_prefix')}${String(nextNumber(db, 'next_invoice_no')).padStart(6, '0')}`;
    const saleId = run(
      db,
      `INSERT INTO sales(invoice_no, at, user_id, shift_id, counter, customer_id, subtotal, line_discount, bill_discount, total,
                         tendered, change_due, on_account, note, approved_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      invoiceNo, at, user.id, shift?.id ?? null, user.counter, customer?.id ?? null, subtotal, lineDiscount, billDiscount, total,
      tendered, change, onAccount, input.note?.trim() || null, approvedBy !== user.id ? approvedBy : null,
    ).id;

    for (const l of lines) {
      run(
        db,
        `INSERT INTO sale_items(sale_id, variant_id, description, qty, unit_price, discount, line_total, unit_cost, return_of_item_id, restock)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        saleId, l.v.id, l.desc, l.qty, l.unitPrice, l.discount, l.lineTotal, l.unitCost, l.returnOf, l.restock,
      );
      if (l.qty > 0) moveStock(db, { variantId: l.v.id, qty: -l.qty, type: 'sale', refId: saleId, unitCost: l.unitCost, userId: user.id, at, checkNegative: true });
      else if (l.restock) moveStock(db, { variantId: l.v.id, qty: -l.qty, type: 'return', refId: saleId, unitCost: l.unitCost, userId: user.id, at });
    }
    for (const p of payRows) {
      run(db, 'INSERT INTO payments(sale_id, method, amount, reference, credit_note_id) VALUES (?, ?, ?, ?, ?)', saleId, p.method, p.amount, p.reference, p.creditNoteId);
    }
    if (issueCreditNote > 0) {
      const code = `${getSetting(db, 'credit_note_prefix')}${String(nextNumber(db, 'next_credit_note_no')).padStart(5, '0')}`;
      run(
        db,
        'INSERT INTO credit_notes(code, customer_id, amount, balance, issued_sale_id, issued_at) VALUES (?, ?, ?, ?, ?, ?)',
        code, customer?.id ?? null, issueCreditNote, issueCreditNote, saleId, at,
      );
    }
    if (approvedBy !== null && approvedBy !== user.id) audit(db, approvedBy, 'approve', 'sale', saleId, { reasons, cashier: user.username });
    if (lines.some((l) => l.qty < 0)) audit(db, user.id, 'return', 'sale', saleId, { invoiceNo, total });
    return getSale(db, saleId)!;
  });
}

export function voidSale(db: DB, user: AuthUser, saleId: number, reason: string) {
  if (!atLeast(user.role, 'manager')) throw forbidden('Only a manager can void a bill');
  if (!reason?.trim()) throw bad('Give a reason for voiding');
  return tx(db, () => {
    const s = get(db, 'SELECT * FROM sales WHERE id = ?', saleId);
    if (!s) throw notFound('Bill');
    if (s.status !== 'completed') throw bad('This bill is already void');
    const laterReturn = get(
      db,
      `SELECT r.invoice_no FROM sale_items ri JOIN sales r ON r.id = ri.sale_id
        WHERE r.status = 'completed' AND ri.return_of_item_id IN (SELECT id FROM sale_items WHERE sale_id = ?) LIMIT 1`,
      saleId,
    );
    if (laterReturn) throw bad(`Items from this bill were returned on ${laterReturn.invoice_no}. Void that bill first.`);
    const issued = all(db, 'SELECT * FROM credit_notes WHERE issued_sale_id = ?', saleId);
    for (const cn of issued) if (cn.balance !== cn.amount || cn.status !== 'active') throw bad(`Credit note ${cn.code} from this bill has already been used`);

    const at = now();
    for (const it of all(db, 'SELECT * FROM sale_items WHERE sale_id = ?', saleId)) {
      if (it.qty > 0) moveStock(db, { variantId: it.variant_id, qty: it.qty, type: 'sale_void', refId: saleId, userId: user.id, at });
      else if (it.restock) moveStock(db, { variantId: it.variant_id, qty: it.qty, type: 'sale_void', refId: saleId, userId: user.id, at });
    }
    for (const p of all(db, "SELECT * FROM payments WHERE sale_id = ? AND method = 'credit_note'", saleId)) {
      run(db, "UPDATE credit_notes SET balance = balance + ?, status = 'active' WHERE id = ?", p.amount, p.credit_note_id);
    }
    run(db, "UPDATE credit_notes SET status = 'void' WHERE issued_sale_id = ?", saleId);
    run(db, "UPDATE sales SET status = 'void', void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?", reason.trim(), user.id, at, saleId);
    audit(db, user.id, 'void', 'sale', saleId, { invoiceNo: s.invoice_no, total: s.total, reason });
    return getSale(db, saleId)!;
  });
}

export function getSale(db: DB, saleId: number) {
  const s = get(
    db,
    `SELECT s.*, u.full_name AS cashier, c.name AS customer_name, c.phone AS customer_phone, vu.full_name AS voided_by_name, au.full_name AS approved_by_name
       FROM sales s JOIN users u ON u.id = s.user_id
       LEFT JOIN customers c ON c.id = s.customer_id
       LEFT JOIN users vu ON vu.id = s.voided_by
       LEFT JOIN users au ON au.id = s.approved_by
      WHERE s.id = ?`,
    saleId,
  );
  if (!s) return undefined;
  const items = all(
    db,
    `SELECT si.*, v.sku, v.barcode, p.name_si, o.sale_id AS return_of_sale_id, os.invoice_no AS return_of_invoice_no,
            (SELECT COALESCE(-SUM(r.qty), 0) FROM sale_items r JOIN sales rs ON rs.id = r.sale_id
              WHERE r.return_of_item_id = si.id AND rs.status = 'completed') AS returned_qty
       FROM sale_items si JOIN variants v ON v.id = si.variant_id JOIN products p ON p.id = v.product_id
       LEFT JOIN sale_items o ON o.id = si.return_of_item_id
       LEFT JOIN sales os ON os.id = o.sale_id
      WHERE si.sale_id = ? ORDER BY si.id`,
    saleId,
  );
  const payments = all(db, 'SELECT * FROM payments WHERE sale_id = ? ORDER BY id', saleId);
  const creditNotes = all(db, 'SELECT * FROM credit_notes WHERE issued_sale_id = ?', saleId);
  const customerBalanceNow = s.customer_id ? customerBalance(db, s.customer_id) : null;
  return { ...s, items, payments, creditNotes, customerBalanceNow } as Row;
}
