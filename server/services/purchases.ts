import { type DB, type Row, all, get, run, now, today, getSetting, nextNumber, audit, tx } from '../db.ts';
import type { AuthUser } from '../auth.ts';
import { bad, notFound } from '../http.ts';
import { moveStock, receiveCost } from './stock.ts';
import { findOpenShift } from './sales.ts';

export interface SupplierPaymentInput {
  amount: number;
  method: 'cash' | 'cheque' | 'bank';
  reference?: string | null;
  bank?: string | null;
  chequeDate?: string | null;
  fromDrawer?: boolean | null;
  note?: string | null;
}

export interface PurchaseInput {
  supplierId: number;
  supplierInvoiceNo?: string | null;
  date?: string | null;
  items: { variantId: number; qty: number; unitCost: number; sellPrice?: number | null }[];
  discount?: number | null;
  note?: string | null;
  payment?: SupplierPaymentInput | null;
}

export function createPurchase(db: DB, user: AuthUser, input: PurchaseInput) {
  return tx(db, () => {
    const sup = get(db, 'SELECT * FROM suppliers WHERE id = ?', input.supplierId);
    if (!sup) throw notFound('Supplier');
    if (!input.items?.length) throw bad('Add at least one item');
    const lines = input.items.map((li, i) => {
      if (!(li.qty > 0)) throw bad(`Line ${i + 1}: quantity must be more than 0`);
      if (!Number.isInteger(li.unitCost) || li.unitCost < 0) throw bad(`Line ${i + 1}: invalid cost`);
      if (!get(db, 'SELECT id FROM variants WHERE id = ?', li.variantId)) throw bad(`Line ${i + 1}: item not found`);
      return { ...li, lineTotal: Math.round(li.qty * li.unitCost) };
    });
    const subtotal = lines.reduce((a, l) => a + l.lineTotal, 0);
    const discount = input.discount ?? 0;
    if (!Number.isInteger(discount) || discount < 0 || discount > subtotal) throw bad('Discount must be between 0 and the GRN subtotal');
    const total = subtotal - discount;
    const at = now();
    const grnNo = `${getSetting(db, 'grn_prefix')}${String(nextNumber(db, 'next_grn_no')).padStart(6, '0')}`;
    const id = run(
      db,
      `INSERT INTO purchases(grn_no, supplier_id, supplier_invoice_no, date, at, user_id, subtotal, discount, total, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      grnNo, sup.id, input.supplierInvoiceNo?.trim() || null, input.date || today(), at, user.id, subtotal, discount, total, input.note?.trim() || null,
    ).id;
    const factor = subtotal > 0 ? total / subtotal : 1; // spread GRN discount into the real cost of each unit
    for (const l of lines) {
      run(db, 'INSERT INTO purchase_items(purchase_id, variant_id, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?)', id, l.variantId, l.qty, l.unitCost, l.lineTotal);
      const realCost = Math.round(l.unitCost * factor);
      receiveCost(db, l.variantId, l.qty, realCost);
      moveStock(db, { variantId: l.variantId, qty: l.qty, type: 'purchase', refId: id, unitCost: realCost, userId: user.id, at });
      if (l.sellPrice != null && Number.isInteger(l.sellPrice) && l.sellPrice >= 0) {
        run(db, 'UPDATE variants SET sell_price = ? WHERE id = ?', l.sellPrice, l.variantId);
      }
    }
    if (input.payment && input.payment.amount > 0) addSupplierPayment(db, user, sup.id, { ...input.payment }, id);
    audit(db, user.id, 'create', 'purchase', id, { grnNo, total });
    return getPurchase(db, id)!;
  });
}

/** Call inside a transaction (or alone: single statement + audit). */
export function addSupplierPayment(db: DB, user: AuthUser, supplierId: number, p: SupplierPaymentInput, purchaseId: number | null = null) {
  if (!Number.isInteger(p.amount) || p.amount <= 0) throw bad('Payment amount must be more than 0');
  if (p.method === 'cheque' && !p.reference) throw bad('Enter the cheque number');
  const fromDrawer = p.method === 'cash' && p.fromDrawer ? 1 : 0;
  const shift = fromDrawer ? findOpenShift(db, user.counter) : undefined;
  if (fromDrawer && !shift) throw bad('No open shift on this counter to take cash from');
  const id = run(
    db,
    `INSERT INTO supplier_payments(supplier_id, purchase_id, at, amount, method, reference, bank, cheque_date, cheque_status, from_drawer, shift_id, user_id, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    supplierId, purchaseId, now(), p.amount, p.method, p.reference?.trim() || null, p.bank?.trim() || null,
    p.method === 'cheque' ? p.chequeDate || today() : null, p.method === 'cheque' ? 'pending' : null,
    fromDrawer, shift?.id ?? null, user.id, p.note?.trim() || null,
  ).id;
  audit(db, user.id, 'create', 'supplier_payment', id, { supplierId, amount: p.amount, method: p.method });
  return id;
}

export function voidPurchase(db: DB, user: AuthUser, id: number, reason: string) {
  if (!reason?.trim()) throw bad('Give a reason for voiding');
  return tx(db, () => {
    const p = get(db, 'SELECT * FROM purchases WHERE id = ?', id);
    if (!p) throw notFound('GRN');
    if (p.status !== 'completed') throw bad('This GRN is already void');
    const at = now();
    for (const it of all(db, 'SELECT * FROM purchase_items WHERE purchase_id = ?', id)) {
      moveStock(db, { variantId: it.variant_id, qty: -it.qty, type: 'purchase_void', refId: id, userId: user.id, at });
    }
    run(db, "UPDATE purchases SET status = 'void', void_reason = ?, voided_by = ? WHERE id = ?", reason.trim(), user.id, id);
    audit(db, user.id, 'void', 'purchase', id, { grnNo: p.grn_no, reason });
    return getPurchase(db, id)!;
  });
}

export function getPurchase(db: DB, id: number) {
  const p = get(
    db,
    `SELECT pu.*, s.name AS supplier_name, u.full_name AS user_name FROM purchases pu
       JOIN suppliers s ON s.id = pu.supplier_id JOIN users u ON u.id = pu.user_id WHERE pu.id = ?`,
    id,
  );
  if (!p) return undefined;
  const items = all(
    db,
    `SELECT pi.*, v.sku, v.barcode, v.size, v.color, p.name FROM purchase_items pi
       JOIN variants v ON v.id = pi.variant_id JOIN products p ON p.id = v.product_id WHERE pi.purchase_id = ? ORDER BY pi.id`,
    id,
  );
  const payments = all(db, "SELECT * FROM supplier_payments WHERE purchase_id = ? AND status = 'ok'", id);
  return { ...p, items, payments } as Row;
}

export function createSupplierReturn(db: DB, user: AuthUser, input: { supplierId: number; items: { variantId: number; qty: number; unitCost?: number | null }[]; note?: string | null }) {
  return tx(db, () => {
    if (!get(db, 'SELECT id FROM suppliers WHERE id = ?', input.supplierId)) throw notFound('Supplier');
    if (!input.items?.length) throw bad('Add at least one item');
    const at = now();
    const lines = input.items.map((li, i) => {
      const v = get(db, 'SELECT * FROM variants WHERE id = ?', li.variantId);
      if (!v) throw bad(`Line ${i + 1}: item not found`);
      if (!(li.qty > 0)) throw bad(`Line ${i + 1}: quantity must be more than 0`);
      const unitCost = li.unitCost ?? v.cost_price;
      return { variantId: v.id, qty: li.qty, unitCost, lineTotal: Math.round(li.qty * unitCost) };
    });
    const total = lines.reduce((a, l) => a + l.lineTotal, 0);
    const id = run(db, 'INSERT INTO supplier_returns(supplier_id, at, user_id, total, note) VALUES (?, ?, ?, ?, ?)', input.supplierId, at, user.id, total, input.note?.trim() || null).id;
    for (const l of lines) {
      run(db, 'INSERT INTO supplier_return_items(return_id, variant_id, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?)', id, l.variantId, l.qty, l.unitCost, l.lineTotal);
      moveStock(db, { variantId: l.variantId, qty: -l.qty, type: 'supplier_return', refId: id, unitCost: l.unitCost, userId: user.id, at, checkNegative: true });
    }
    audit(db, user.id, 'create', 'supplier_return', id, { total });
    return { id, total };
  });
}
