import { type DB, get, run, now, getSetting } from '../db.ts';
import { bad, notFound } from '../http.ts';

export type MovementType =
  | 'opening'
  | 'purchase'
  | 'sale'
  | 'return'
  | 'adjustment'
  | 'supplier_return'
  | 'sale_void'
  | 'purchase_void';

/**
 * The ONLY place stock changes. Updates the cached qty on the variant and writes the ledger row.
 * Must be called inside a transaction.
 */
export function moveStock(
  db: DB,
  o: { variantId: number; qty: number; type: MovementType; refId?: number | null; unitCost?: number | null; userId: number | null; note?: string | null; at?: string; checkNegative?: boolean },
) {
  const v = get(db, 'SELECT id, stock_qty, sku FROM variants WHERE id = ?', o.variantId);
  if (!v) throw notFound('Item variant');
  const balance = round3(v.stock_qty + o.qty);
  if (o.checkNegative && o.qty < 0 && balance < 0 && getSetting(db, 'allow_negative_stock') !== '1') {
    throw bad(`Not enough stock for ${v.sku} (in stock: ${v.stock_qty})`, 'NO_STOCK');
  }
  const at = o.at ?? now();
  run(db, 'UPDATE variants SET stock_qty = ?, updated_at = ? WHERE id = ?', balance, at, o.variantId);
  run(
    db,
    'INSERT INTO stock_movements(at, variant_id, qty, balance_after, type, ref_id, unit_cost, user_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    at,
    o.variantId,
    o.qty,
    balance,
    o.type,
    o.refId ?? null,
    o.unitCost ?? null,
    o.userId,
    o.note ?? null,
  );
  return balance;
}

/** Weighted average cost after receiving `qty` at `unitCost`. */
export function receiveCost(db: DB, variantId: number, qty: number, unitCost: number) {
  const v = get(db, 'SELECT stock_qty, cost_price FROM variants WHERE id = ?', variantId)!;
  const oldQty = Math.max(0, v.stock_qty);
  const newCost = oldQty + qty > 0 ? Math.round((oldQty * v.cost_price + qty * unitCost) / (oldQty + qty)) : unitCost;
  run(db, 'UPDATE variants SET cost_price = ? WHERE id = ?', newCost, variantId);
}

export const round3 = (n: number) => Math.round(n * 1000) / 1000;
