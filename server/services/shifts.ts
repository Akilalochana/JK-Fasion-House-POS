import { type DB, all, get, run, now, audit, tx } from '../db.ts';
import type { AuthUser } from '../auth.ts';
import { bad, notFound } from '../http.ts';
import { findOpenShift } from './sales.ts';

export const DENOMINATIONS = [500000, 200000, 100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100]; // cents (LKR notes & coins)

export function openShift(db: DB, user: AuthUser, openingFloat: number) {
  if (!Number.isInteger(openingFloat) || openingFloat < 0) throw bad('Opening cash must be 0 or more');
  return tx(db, () => {
    if (findOpenShift(db, user.counter)) throw bad(`${user.counter} already has an open shift`);
    const id = run(db, 'INSERT INTO shifts(counter, user_id, opened_at, opening_float) VALUES (?, ?, ?, ?)', user.counter, user.id, now(), openingFloat).id;
    audit(db, user.id, 'open', 'shift', id, { counter: user.counter, openingFloat });
    return shiftSummary(db, id);
  });
}

/** Everything that happened in a shift; used for the close screen and the Z-report. */
export function shiftSummary(db: DB, shiftId: number) {
  const sh = get(
    db,
    `SELECT sh.*, u.full_name AS opened_by_name, cu.full_name AS closed_by_name FROM shifts sh
       JOIN users u ON u.id = sh.user_id LEFT JOIN users cu ON cu.id = sh.closed_by WHERE sh.id = ?`,
    shiftId,
  );
  if (!sh) throw notFound('Shift');
  const sales = get(
    db,
    `SELECT COUNT(*) AS bills,
            COALESCE(SUM(CASE WHEN total > 0 THEN total ELSE 0 END), 0) AS gross_sales,
            COALESCE(SUM(CASE WHEN total < 0 THEN -total ELSE 0 END), 0) AS refunds,
            COALESCE(SUM(total), 0) AS net_sales,
            COALESCE(SUM(line_discount + bill_discount), 0) AS discounts,
            COALESCE(SUM(on_account), 0) AS on_account
       FROM sales WHERE shift_id = ? AND status = 'completed'`,
    shiftId,
  )!;
  const voids = get(db, "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS amount FROM sales WHERE shift_id = ? AND status = 'void'", shiftId)!;
  const byMethod = all(
    db,
    `SELECT p.method, SUM(p.amount) AS amount FROM payments p JOIN sales s ON s.id = p.sale_id
      WHERE s.shift_id = ? AND s.status = 'completed' GROUP BY p.method`,
    shiftId,
  );
  const custPays = all(db, "SELECT method, SUM(amount) AS amount FROM customer_payments WHERE shift_id = ? AND status = 'ok' GROUP BY method", shiftId);
  const expensesCash = get<{ a: number }>(db, "SELECT COALESCE(SUM(amount), 0) AS a FROM expenses WHERE shift_id = ? AND from_drawer = 1 AND status = 'ok'", shiftId)!.a;
  const supplierCash = get<{ a: number }>(db, "SELECT COALESCE(SUM(amount), 0) AS a FROM supplier_payments WHERE shift_id = ? AND from_drawer = 1 AND status = 'ok'", shiftId)!.a;
  const cashSales = byMethod.find((m) => m.method === 'cash')?.amount ?? 0;
  const cashReceipts = custPays.find((m) => m.method === 'cash')?.amount ?? 0;
  const expectedCash = sh.opening_float + cashSales + cashReceipts - expensesCash - supplierCash;
  return { shift: sh, sales, voids, byMethod, customerPayments: custPays, expensesCash, supplierCash, cashSales, cashReceipts, expectedCash };
}

export function closeShift(db: DB, user: AuthUser, input: { denominations: Record<string, number>; note?: string | null }) {
  return tx(db, () => {
    const sh = findOpenShift(db, user.counter);
    if (!sh) throw bad(`No open shift on ${user.counter}`);
    const held = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM held_bills WHERE counter = ?', user.counter)!.n;
    if (held > 0) throw bad(`There are ${held} held bill(s) on this counter. Finish or delete them before closing.`);
    let counted = 0;
    for (const [k, count] of Object.entries(input.denominations ?? {})) {
      const value = Number(k);
      if (!Number.isInteger(count) || count < 0) throw bad('Counts must be whole numbers');
      counted += value * count;
    }
    const sum = shiftSummary(db, sh.id);
    run(
      db,
      "UPDATE shifts SET status = 'closed', closed_at = ?, closed_by = ?, expected_cash = ?, counted_cash = ?, denominations = ?, note = ? WHERE id = ?",
      now(), user.id, sum.expectedCash, counted, JSON.stringify(input.denominations ?? {}), input.note?.trim() || null, sh.id,
    );
    audit(db, user.id, 'close', 'shift', sh.id, { expected: sum.expectedCash, counted, difference: counted - sum.expectedCash });
    return shiftSummary(db, sh.id);
  });
}
