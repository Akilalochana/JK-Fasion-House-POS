import { type DB, get } from '../db.ts';

// One formula per balance, used by every screen and report (old bug B5: two views used different discount maths).

export const CUSTOMER_BALANCE_SQL = `(
  c.opening_balance
  + COALESCE((SELECT SUM(s.on_account) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0)
  - COALESCE((SELECT SUM(p.amount) FROM customer_payments p WHERE p.customer_id = c.id AND p.status = 'ok'), 0)
)`;

export const SUPPLIER_BALANCE_SQL = `(
  sp.opening_balance
  + COALESCE((SELECT SUM(pu.total) FROM purchases pu WHERE pu.supplier_id = sp.id AND pu.status = 'completed'), 0)
  - COALESCE((SELECT SUM(x.amount) FROM supplier_payments x WHERE x.supplier_id = sp.id AND x.status = 'ok'
               AND COALESCE(x.cheque_status, '') <> 'bounced'), 0)
  - COALESCE((SELECT SUM(r.total) FROM supplier_returns r WHERE r.supplier_id = sp.id), 0)
)`;

export function customerBalance(db: DB, customerId: number): number {
  return get<{ b: number }>(db, `SELECT ${CUSTOMER_BALANCE_SQL} AS b FROM customers c WHERE c.id = ?`, customerId)?.b ?? 0;
}

export function supplierBalance(db: DB, supplierId: number): number {
  return get<{ b: number }>(db, `SELECT ${SUPPLIER_BALANCE_SQL} AS b FROM suppliers sp WHERE sp.id = ?`, supplierId)?.b ?? 0;
}
