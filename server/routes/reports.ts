import { Router } from 'express';
import { z } from 'zod';
import { type DB, all, get, today } from '../db.ts';
import { requireRole } from '../auth.ts';
import { parse, zDate } from '../http.ts';
import { CUSTOMER_BALANCE_SQL, SUPPLIER_BALANCE_SQL } from '../services/balances.ts';

// Each line's real revenue = line total minus its share of the bill discount (returns already carry their net refund value).
// Cost of damaged returns (restock = 0) is not given back, so the loss shows in profit.
const LINES_CTE = `
WITH s AS (SELECT * FROM sales WHERE status = 'completed' AND at >= ? AND at < date(?, '+1 day')),
base AS (SELECT si.sale_id, SUM(CASE WHEN si.qty > 0 THEN si.line_total ELSE 0 END) AS b FROM sale_items si JOIN s ON s.id = si.sale_id GROUP BY si.sale_id),
li AS (
  SELECT si.*, s.at, s.user_id, s.customer_id,
         CASE WHEN si.qty > 0 AND base.b > 0 THEN si.line_total - (s.bill_discount * 1.0 * si.line_total / base.b) ELSE si.line_total END AS net,
         CASE WHEN si.qty < 0 AND si.restock = 0 THEN 0 ELSE si.qty * si.unit_cost END AS cost
    FROM sale_items si JOIN s ON s.id = si.sale_id JOIN base ON base.sale_id = si.sale_id
)`;

const GROUPS: Record<string, { key: string; label: string; join?: string; order?: string }> = {
  day: { key: 'substr(li.at, 1, 10)', label: 'substr(li.at, 1, 10)', order: 'key' },
  month: { key: 'substr(li.at, 1, 7)', label: 'substr(li.at, 1, 7)', order: 'key' },
  hour: { key: 'substr(li.at, 12, 2)', label: "substr(li.at, 12, 2) || ':00'", order: 'key' },
  weekday: { key: "strftime('%w', li.at)", label: "CASE strftime('%w', li.at) WHEN '0' THEN 'Sunday' WHEN '1' THEN 'Monday' WHEN '2' THEN 'Tuesday' WHEN '3' THEN 'Wednesday' WHEN '4' THEN 'Thursday' WHEN '5' THEN 'Friday' ELSE 'Saturday' END", order: 'key' },
  item: { key: 'li.variant_id', label: "v.sku || ' - ' || li.description" },
  product: { key: 'v.product_id', label: 'p.name' },
  category: { key: 'p.category_id', label: "COALESCE(c.name, '(no category)')" },
  brand: { key: 'p.brand', label: "COALESCE(p.brand, '(no brand)')" },
  supplier: { key: 'p.supplier_id', label: "COALESCE(sp.name, '(no supplier)')" },
  size: { key: 'v.size', label: "COALESCE(v.size, '-')" },
  color: { key: 'v.color', label: "COALESCE(v.color, '-')" },
  cashier: { key: 'li.user_id', label: 'u.full_name' },
  customer: { key: 'li.customer_id', label: "COALESCE(cu.name, 'Walk-in')" },
};

const range = z.object({ from: zDate.default(today()), to: zDate.default(today()) });

export function reportRoutes(db: DB) {
  const r = Router();
  r.use('/reports', requireRole('manager'));

  r.get('/reports/dashboard', (_req, res) => {
    const t = today();
    const d30 = new Date(Date.now() - 29 * 86_400_000);
    const from30 = `${d30.getFullYear()}-${String(d30.getMonth() + 1).padStart(2, '0')}-${String(d30.getDate()).padStart(2, '0')}`;
    const todaySales = get(db, `SELECT COUNT(*) AS bills, COALESCE(SUM(total), 0) AS net FROM sales WHERE status = 'completed' AND at >= ? AND at < date(?, '+1 day')`, t, t)!;
    const todayProfit = get(db, `${LINES_CTE} SELECT COALESCE(SUM(net - cost), 0) AS profit, COALESCE(SUM(CASE WHEN qty > 0 THEN qty ELSE 0 END), 0) AS units FROM li`, t, t)!;
    const byMethod = all(
      db,
      `SELECT p.method, SUM(p.amount) AS amount FROM payments p JOIN sales s ON s.id = p.sale_id
        WHERE s.status = 'completed' AND s.at >= ? AND s.at < date(?, '+1 day') GROUP BY p.method`,
      t, t,
    );
    const daily = all(
      db,
      `${LINES_CTE} SELECT substr(at, 1, 10) AS day, ROUND(SUM(net)) AS net, ROUND(SUM(net - cost)) AS profit FROM li GROUP BY day ORDER BY day`,
      from30, t,
    );
    const top = all(
      db,
      `${LINES_CTE} SELECT p.name, SUM(li.qty) AS qty, ROUND(SUM(li.net)) AS net FROM li JOIN variants v ON v.id = li.variant_id JOIN products p ON p.id = v.product_id
        GROUP BY p.id ORDER BY net DESC LIMIT 10`,
      from30, t,
    );
    const stock = get(
      db,
      `SELECT SUM(CASE WHEN stock_qty <= 0 THEN 1 ELSE 0 END) AS out_count,
              SUM(CASE WHEN stock_qty > 0 AND stock_qty <= reorder_level THEN 1 ELSE 0 END) AS low_count,
              COALESCE(SUM(CASE WHEN stock_qty > 0 THEN stock_qty * cost_price ELSE 0 END), 0) AS value_cost
         FROM variants WHERE active = 1`,
    )!;
    const receivable = get(db, `SELECT COALESCE(SUM(b), 0) AS v FROM (SELECT ${CUSTOMER_BALANCE_SQL} AS b FROM customers c) WHERE b > 0`)!.v;
    const payable = get(db, `SELECT COALESCE(SUM(b), 0) AS v FROM (SELECT ${SUPPLIER_BALANCE_SQL} AS b FROM suppliers sp) WHERE b > 0`)!.v;
    const chequesDue = all(
      db,
      `SELECT x.id, x.amount, x.reference, x.bank, x.cheque_date, s.name AS supplier_name FROM supplier_payments x JOIN suppliers s ON s.id = x.supplier_id
        WHERE x.method = 'cheque' AND x.cheque_status = 'pending' AND x.status = 'ok' AND x.cheque_date <= date(?, '+7 day') ORDER BY x.cheque_date`,
      t,
    );
    res.json({ today: { ...todaySales, ...todayProfit }, byMethod, daily, top, stock, receivable, payable, chequesDue });
  });

  r.get('/reports/sales', (req, res) => {
    const q = parse(range.extend({ groupBy: z.enum(Object.keys(GROUPS) as [string, ...string[]]).default('day') }), req.query);
    const g = GROUPS[q.groupBy]!;
    const rows = all(
      db,
      `${LINES_CTE}
       SELECT ${g.key} AS key, ${g.label} AS label,
              SUM(CASE WHEN li.qty > 0 THEN li.qty ELSE 0 END) AS qty_sold,
              SUM(CASE WHEN li.qty < 0 THEN -li.qty ELSE 0 END) AS qty_returned,
              COUNT(DISTINCT li.sale_id) AS bills,
              ROUND(SUM(li.net)) AS net, ROUND(SUM(li.cost)) AS cost, ROUND(SUM(li.net - li.cost)) AS profit
         FROM li JOIN variants v ON v.id = li.variant_id JOIN products p ON p.id = v.product_id
         LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN suppliers sp ON sp.id = p.supplier_id
         LEFT JOIN users u ON u.id = li.user_id LEFT JOIN customers cu ON cu.id = li.customer_id
        GROUP BY ${g.key} ORDER BY ${g.order === 'key' ? 'key' : 'net DESC'}`,
      q.from, q.to,
    );
    const totals = get(
      db,
      `SELECT COUNT(*) AS bills, COALESCE(SUM(total), 0) AS net, COALESCE(SUM(line_discount + bill_discount), 0) AS discounts,
              COALESCE(SUM(CASE WHEN total < 0 THEN -total ELSE 0 END), 0) AS refunds, COALESCE(SUM(on_account), 0) AS on_account
         FROM sales WHERE status = 'completed' AND at >= ? AND at < date(?, '+1 day')`,
      q.from, q.to,
    );
    const byMethod = all(
      db,
      `SELECT p.method, SUM(p.amount) AS amount FROM payments p JOIN sales s ON s.id = p.sale_id
        WHERE s.status = 'completed' AND s.at >= ? AND s.at < date(?, '+1 day') GROUP BY p.method ORDER BY amount DESC`,
      q.from, q.to,
    );
    const voids = get(db, "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS amount FROM sales WHERE status = 'void' AND at >= ? AND at < date(?, '+1 day')", q.from, q.to);
    res.json({ rows, totals, byMethod, voids });
  });

  r.get('/reports/stock', (req, res) => {
    const q = parse(
      z.object({
        category_id: z.coerce.number().int().optional(),
        supplier_id: z.coerce.number().int().optional(),
        only: z.enum(['all', 'in', 'low', 'out']).default('all'),
      }),
      req.query,
    );
    const where = ['v.active = 1', 'p.active = 1'];
    const params: number[] = [];
    if (q.category_id) (where.push('p.category_id = ?'), params.push(q.category_id));
    if (q.supplier_id) (where.push('p.supplier_id = ?'), params.push(q.supplier_id));
    if (q.only === 'in') where.push('v.stock_qty > 0');
    if (q.only === 'low') where.push('v.stock_qty <= v.reorder_level');
    if (q.only === 'out') where.push('v.stock_qty <= 0');
    const rows = all(
      db,
      `SELECT v.id, v.sku, v.barcode, p.name, v.size, v.color, c.name AS category, sp.name AS supplier, v.stock_qty, v.reorder_level,
              v.cost_price, v.sell_price, ROUND(MAX(v.stock_qty, 0) * v.cost_price) AS value_cost, ROUND(MAX(v.stock_qty, 0) * v.sell_price) AS value_retail,
              (SELECT MAX(s.at) FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE si.variant_id = v.id AND si.qty > 0 AND s.status = 'completed') AS last_sold
         FROM variants v JOIN products p ON p.id = v.product_id
         LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN suppliers sp ON sp.id = p.supplier_id
        WHERE ${where.join(' AND ')} ORDER BY p.name, v.size, v.color`,
      ...params,
    );
    const totals = rows.reduce((a, r) => ({ qty: a.qty + Math.max(0, r.stock_qty), cost: a.cost + r.value_cost, retail: a.retail + r.value_retail }), { qty: 0, cost: 0, retail: 0 });
    res.json({ rows, totals });
  });

  // Items with stock that did not sell for N days (very useful for fashion: find what to put on sale).
  r.get('/reports/slow-moving', (req, res) => {
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(3650).default(60) }), req.query);
    res.json(
      all(
        db,
        `SELECT * FROM (
           SELECT v.id, v.sku, p.name, v.size, v.color, v.stock_qty, v.sell_price, ROUND(v.stock_qty * v.cost_price) AS value_cost,
                  (SELECT MAX(s.at) FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE si.variant_id = v.id AND si.qty > 0 AND s.status = 'completed') AS last_sold,
                  COALESCE((SELECT MIN(pu.date) FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id WHERE pi.variant_id = v.id),
                           (SELECT MIN(at) FROM stock_movements m WHERE m.variant_id = v.id)) AS first_in
             FROM variants v JOIN products p ON p.id = v.product_id WHERE v.active = 1 AND v.stock_qty > 0)
          WHERE COALESCE(last_sold, first_in, '2000-01-01') < date('now', 'localtime', ?)
          ORDER BY value_cost DESC`,
        `-${q.days} day`,
      ),
    );
  });

  r.get('/reports/receivables', (_req, res) => {
    res.json(
      all(
        db,
        `SELECT * FROM (SELECT c.id, c.name, c.phone, c.credit_limit, ${CUSTOMER_BALANCE_SQL} AS balance,
                (SELECT MAX(at) FROM customer_payments WHERE customer_id = c.id AND status = 'ok') AS last_payment
           FROM customers c) WHERE balance <> 0 ORDER BY balance DESC`,
      ),
    );
  });

  r.get('/reports/payables', (_req, res) => {
    res.json(
      all(
        db,
        `SELECT * FROM (SELECT sp.id, sp.name, sp.phone, sp.credit_days, ${SUPPLIER_BALANCE_SQL} AS balance,
                (SELECT MAX(at) FROM supplier_payments WHERE supplier_id = sp.id AND status = 'ok') AS last_payment
           FROM suppliers sp) WHERE balance <> 0 ORDER BY balance DESC`,
      ),
    );
  });

  r.get('/reports/cheques', (req, res) => {
    const status = String(req.query.status ?? 'pending');
    res.json({
      issued: all(
        db,
        `SELECT x.*, s.name AS party FROM supplier_payments x JOIN suppliers s ON s.id = x.supplier_id
          WHERE x.method = 'cheque' AND x.status = 'ok' AND (? = 'all' OR x.cheque_status = ?) ORDER BY x.cheque_date LIMIT 500`,
        status, status,
      ),
      received: all(
        db,
        `SELECT x.*, c.name AS party FROM customer_payments x JOIN customers c ON c.id = x.customer_id
          WHERE x.method = 'cheque' AND x.status = 'ok' ORDER BY x.cheque_date DESC LIMIT 200`,
      ),
    });
  });

  r.get('/reports/purchases', (req, res) => {
    const q = parse(range.extend({ groupBy: z.enum(['supplier', 'item', 'day']).default('supplier') }), req.query);
    const g = { supplier: ['pu.supplier_id', 's.name'], item: ['pi.variant_id', "v.sku || ' - ' || p.name || COALESCE(' / ' || v.size, '') || COALESCE(' / ' || v.color, '')"], day: ['pu.date', 'pu.date'] }[q.groupBy]!;
    res.json(
      all(
        db,
        `SELECT ${g[0]} AS key, ${g[1]} AS label, COUNT(DISTINCT pu.id) AS grns, SUM(pi.qty) AS qty,
                ROUND(SUM(pi.line_total * (CASE WHEN pu.subtotal > 0 THEN pu.total * 1.0 / pu.subtotal ELSE 1 END))) AS amount
           FROM purchases pu JOIN purchase_items pi ON pi.purchase_id = pu.id JOIN suppliers s ON s.id = pu.supplier_id
           JOIN variants v ON v.id = pi.variant_id JOIN products p ON p.id = v.product_id
          WHERE pu.status = 'completed' AND pu.date BETWEEN ? AND ? GROUP BY ${g[0]} ORDER BY ${q.groupBy === 'day' ? 'key' : 'amount DESC'}`,
        q.from, q.to,
      ),
    );
  });

  r.get('/reports/profit-loss', (req, res) => {
    const q = parse(range, req.query);
    const sales = get(db, `${LINES_CTE} SELECT COALESCE(ROUND(SUM(net)), 0) AS revenue, COALESCE(ROUND(SUM(cost)), 0) AS cost FROM li`, q.from, q.to)!;
    const expenses = all(db, "SELECT category, SUM(amount) AS amount FROM expenses WHERE status = 'ok' AND date BETWEEN ? AND ? GROUP BY category ORDER BY amount DESC", q.from, q.to);
    const adjustments = get(
      db,
      `SELECT COALESCE(ROUND(SUM(qty * COALESCE(unit_cost, 0))), 0) AS value FROM stock_movements WHERE type = 'adjustment' AND at >= ? AND at < date(?, '+1 day')`,
      q.from, q.to,
    )!.value;
    const totalExpenses = expenses.reduce((a, e) => a + e.amount, 0);
    const gross = sales.revenue - sales.cost;
    res.json({ ...sales, gross, expenses, totalExpenses, stockAdjustments: adjustments, net: gross - totalExpenses + adjustments });
  });

  return r;
}
