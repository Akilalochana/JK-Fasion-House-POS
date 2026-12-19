import { Router } from 'express';
import { z } from 'zod';
import { type DB, all, get, run, now, audit, tx, nextNumber } from '../db.ts';
import { requireRole } from '../auth.ts';
import { parse, bad, notFound, zId, zOptText } from '../http.ts';
import { moveStock, round3 } from '../services/stock.ts';

const variantBody = z.object({
  id: z.number().int().positive().optional(),
  sku: z.string().trim().max(40).optional().nullable(),
  barcode: z.string().trim().max(60).optional().nullable(),
  size: zOptText,
  color: zOptText,
  cost_price: z.number().int().nonnegative(),
  sell_price: z.number().int().nonnegative(),
  reorder_level: z.number().nonnegative().default(0),
  opening_qty: z.number().nonnegative().optional(),
  active: z.boolean().optional(),
});

const productBody = z.object({
  name: z.string().trim().min(1, 'enter the item name').max(200),
  name_si: zOptText,
  category_id: z.number().int().positive().optional().nullable(),
  brand: zOptText,
  supplier_id: z.number().int().positive().optional().nullable(),
  description: zOptText,
  max_discount_pct: z.number().min(0).max(100).optional().nullable(),
  active: z.boolean().optional(),
  variants: z.array(variantBody).min(1, 'add at least one variant'),
});

/** Columns returned for an item line everywhere in the UI (POS, GRN, labels, stock). */
export const VARIANT_SELECT = `
  SELECT v.id, v.product_id, v.sku, v.barcode, v.size, v.color, v.cost_price, v.sell_price, v.reorder_level, v.stock_qty, v.active,
         p.name, p.name_si, p.brand, p.max_discount_pct, p.active AS product_active, c.name AS category, s.name AS supplier
    FROM variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id`;

export function productRoutes(db: DB) {
  const r = Router();

  // ---------- categories ----------
  r.get('/categories', (_req, res) => res.json(all(db, 'SELECT * FROM categories ORDER BY active DESC, name')));
  r.post('/categories', requireRole('manager'), (req, res) => {
    const b = parse(z.object({ name: z.string().trim().min(1).max(80) }), req.body);
    res.json({ id: run(db, 'INSERT INTO categories(name) VALUES (?)', b.name).id });
  });
  r.put('/categories/:id', requireRole('manager'), (req, res) => {
    const b = parse(z.object({ name: z.string().trim().min(1).max(80), active: z.boolean() }), req.body);
    run(db, 'UPDATE categories SET name = ?, active = ? WHERE id = ?', b.name, b.active ? 1 : 0, parse(zId, req.params.id));
    res.json({ ok: true });
  });

  // ---------- item lookup for POS / GRN ----------
  // Exact scan: barcode or SKU.
  r.get('/variants/lookup', (req, res) => {
    const code = String(req.query.code ?? '').trim();
    if (!code) throw bad('Enter a barcode');
    const v = get(db, `${VARIANT_SELECT} WHERE (v.barcode = ? OR v.sku = ?) LIMIT 1`, code, code);
    if (!v) throw notFound(`Item with code "${code}"`);
    res.json(v);
  });

  // Free-text search (each word must match name, Sinhala name, SKU, barcode, brand, size or colour).
  r.get('/variants/search', (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const includeInactive = req.query.all === '1';
    const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
    const where = words.map(() => "(p.name LIKE ? OR p.name_si LIKE ? OR v.sku LIKE ? OR v.barcode LIKE ? OR p.brand LIKE ? OR v.size LIKE ? OR v.color LIKE ?)");
    const params = words.flatMap((w) => Array(7).fill(`%${w}%`));
    if (!includeInactive) where.push('v.active = 1 AND p.active = 1');
    const rows = all(db, `${VARIANT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.name, v.size, v.color LIMIT 50`, ...params);
    res.json(rows);
  });

  // ---------- product list ----------
  r.get('/products', (req, res) => {
    const q = parse(
      z.object({
        q: z.string().optional(),
        category_id: z.coerce.number().int().optional(),
        supplier_id: z.coerce.number().int().optional(),
        status: z.enum(['active', 'inactive', 'all']).default('active'),
        stock: z.enum(['all', 'low', 'out']).default('all'),
        limit: z.coerce.number().int().min(1).max(1000).default(300),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      req.query,
    );
    const where: string[] = [];
    const params: (string | number)[] = [];
    for (const w of (q.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5)) {
      where.push('(p.name LIKE ? OR p.name_si LIKE ? OR p.brand LIKE ? OR EXISTS (SELECT 1 FROM variants x WHERE x.product_id = p.id AND (x.sku LIKE ? OR x.barcode LIKE ?)))');
      params.push(...Array(5).fill(`%${w}%`));
    }
    if (q.category_id) (where.push('p.category_id = ?'), params.push(q.category_id));
    if (q.supplier_id) (where.push('p.supplier_id = ?'), params.push(q.supplier_id));
    if (q.status !== 'all') where.push(`p.active = ${q.status === 'active' ? 1 : 0}`);
    if (q.stock === 'low') where.push('EXISTS (SELECT 1 FROM variants x WHERE x.product_id = p.id AND x.active = 1 AND x.stock_qty <= x.reorder_level)');
    if (q.stock === 'out') where.push('EXISTS (SELECT 1 FROM variants x WHERE x.product_id = p.id AND x.active = 1 AND x.stock_qty <= 0)');
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const rows = all(
      db,
      `SELECT p.id, p.name, p.name_si, p.brand, p.active, c.name AS category, s.name AS supplier,
              COUNT(v.id) AS variant_count, COALESCE(SUM(v.stock_qty), 0) AS stock_qty,
              MIN(v.sell_price) AS min_price, MAX(v.sell_price) AS max_price,
              SUM(CASE WHEN v.active = 1 AND v.stock_qty <= v.reorder_level THEN 1 ELSE 0 END) AS low_count,
              GROUP_CONCAT(v.barcode, ' ') AS barcodes
         FROM products p LEFT JOIN variants v ON v.product_id = p.id
         LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN suppliers s ON s.id = p.supplier_id
         ${w} GROUP BY p.id ORDER BY p.name LIMIT ? OFFSET ?`,
      ...params, q.limit, q.offset,
    );
    const total = get<{ n: number }>(db, `SELECT COUNT(*) AS n FROM products p ${w}`, ...params)!.n;
    res.json({ rows, total });
  });

  r.get('/products/:id', (req, res) => {
    const id = parse(zId, req.params.id);
    const p = get(db, 'SELECT * FROM products WHERE id = ?', id);
    if (!p) throw notFound('Item');
    p.variants = all(db, 'SELECT * FROM variants WHERE product_id = ? ORDER BY id', id);
    res.json(p);
  });

  function saveVariant(productId: number, v: z.infer<typeof variantBody>, userId: number, at: string) {
    const barcode = v.barcode || null;
    if (v.id) {
      const old = get(db, 'SELECT * FROM variants WHERE id = ? AND product_id = ?', v.id, productId);
      if (!old) throw bad('Variant does not belong to this item');
      run(
        db,
        `UPDATE variants SET sku = ?, barcode = ?, size = ?, color = ?, cost_price = ?, sell_price = ?, reorder_level = ?, active = ?, updated_at = ? WHERE id = ?`,
        v.sku || old.sku, barcode ?? old.sku, v.size, v.color, v.cost_price, v.sell_price, v.reorder_level, v.active === false ? 0 : 1, at, v.id,
      );
      if (old.sell_price !== v.sell_price || old.cost_price !== v.cost_price) {
        audit(db, userId, 'price_change', 'variant', v.id, { sku: old.sku, sell: [old.sell_price, v.sell_price], cost: [old.cost_price, v.cost_price] });
      }
      return v.id;
    }
    const sku = v.sku || String(nextNumber(db, 'next_sku'));
    const id = run(
      db,
      `INSERT INTO variants(product_id, sku, barcode, size, color, cost_price, sell_price, reorder_level, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      productId, sku, barcode ?? sku, v.size, v.color, v.cost_price, v.sell_price, v.reorder_level, v.active === false ? 0 : 1, at, at,
    ).id;
    if (v.opening_qty && v.opening_qty > 0) {
      moveStock(db, { variantId: id, qty: v.opening_qty, type: 'opening', unitCost: v.cost_price, userId, at, note: 'Opening stock' });
    }
    return id;
  }

  r.post('/products', requireRole('manager'), (req, res) => {
    const b = parse(productBody, req.body);
    const id = tx(db, () => {
      const at = now();
      const pid = run(
        db,
        `INSERT INTO products(name, name_si, category_id, brand, supplier_id, description, max_discount_pct, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        b.name, b.name_si, b.category_id ?? null, b.brand, b.supplier_id ?? null, b.description, b.max_discount_pct ?? null, b.active === false ? 0 : 1, at, at,
      ).id;
      for (const v of b.variants) saveVariant(pid, { ...v, id: undefined }, req.user.id, at);
      audit(db, req.user.id, 'create', 'product', pid, { name: b.name });
      return pid;
    });
    res.json({ id });
  });

  r.put('/products/:id', requireRole('manager'), (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(productBody, req.body);
    tx(db, () => {
      if (!get(db, 'SELECT id FROM products WHERE id = ?', id)) throw notFound('Item');
      const at = now();
      run(
        db,
        `UPDATE products SET name = ?, name_si = ?, category_id = ?, brand = ?, supplier_id = ?, description = ?, max_discount_pct = ?, active = ?, updated_at = ? WHERE id = ?`,
        b.name, b.name_si, b.category_id ?? null, b.brand, b.supplier_id ?? null, b.description, b.max_discount_pct ?? null, b.active === false ? 0 : 1, at, id,
      );
      for (const v of b.variants) saveVariant(id, v, req.user.id, at);
      audit(db, req.user.id, 'update', 'product', id, { name: b.name });
    });
    res.json({ id });
  });

  // ---------- stock ----------
  r.post('/stock/adjust', requireRole('manager'), (req, res) => {
    const b = parse(
      z.object({
        items: z.array(z.object({ variantId: z.number().int().positive(), countedQty: z.number().nonnegative() })).min(1),
        reason: z.string().trim().min(1, 'give a reason'),
      }),
      req.body,
    );
    const changed = tx(db, () => {
      const at = now();
      let n = 0;
      for (const it of b.items) {
        const v = get(db, 'SELECT stock_qty, cost_price FROM variants WHERE id = ?', it.variantId);
        if (!v) throw bad('Item not found');
        const diff = round3(it.countedQty - v.stock_qty);
        if (diff === 0) continue;
        moveStock(db, { variantId: it.variantId, qty: diff, type: 'adjustment', unitCost: v.cost_price, userId: req.user.id, at, note: b.reason });
        n++;
      }
      audit(db, req.user.id, 'stock_adjust', 'variant', null, { reason: b.reason, lines: b.items.length, changed: n });
      return n;
    });
    res.json({ changed });
  });

  r.get('/stock/movements', (req, res) => {
    const variantId = parse(zId, req.query.variantId);
    res.json(
      all(
        db,
        `SELECT m.*, u.full_name AS user_name,
                CASE m.type WHEN 'sale' THEN (SELECT invoice_no FROM sales WHERE id = m.ref_id)
                            WHEN 'return' THEN (SELECT invoice_no FROM sales WHERE id = m.ref_id)
                            WHEN 'sale_void' THEN (SELECT invoice_no FROM sales WHERE id = m.ref_id)
                            WHEN 'purchase' THEN (SELECT grn_no FROM purchases WHERE id = m.ref_id)
                            WHEN 'purchase_void' THEN (SELECT grn_no FROM purchases WHERE id = m.ref_id) END AS ref_no
           FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id
          WHERE m.variant_id = ? ORDER BY m.id DESC LIMIT 500`,
        variantId,
      ),
    );
  });

  return r;
}
