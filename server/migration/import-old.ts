// Imports data from the old POS system (MySQL dump file) into the new database.
//
//   npm run migrate-old -- "C:\path\to\jk_fashion_house 20260304 1117.sql"
//
// Safe to run only on a NEW (empty) database. It refuses if sales already exist.
// What is imported: suppliers, customers, items (as products with one variant each), all invoices
// (history for reports, marked imported), GRNs, supplier payments, supplier returns, and the current
// stock of every item (as an opening stock entry calculated the same way the old system did).
import fs from 'node:fs';
import { openDb, all, get, run, now, tx, setSetting, getSetting, type DB } from '../db.ts';
import { parseDump, type DumpRow } from './mysqldump.ts';
import { ensureAdmin } from '../app.ts';
import { hashPassword } from '../auth.ts';
import { moveStock } from '../services/stock.ts';
import { supplierBalance } from '../services/balances.ts';

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('Usage: npm run migrate-old -- "<path to old .sql dump>"');
  process.exit(1);
}

const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const num = (v: unknown) => Number(v ?? 0);
const str = (v: unknown) => (v == null ? null : String(v).trim() || null);

export function importOld(db: DB, tables: Map<string, DumpRow[]>) {
  const T = (name: string) => tables.get(name) ?? [];
  if (get(db, 'SELECT id FROM sales LIMIT 1')) throw new Error('This database already has sales. Import only into a new, empty database.');
  ensureAdmin(db);
  const report: Record<string, number | string> = {};

  tx(db, () => {
    const at = now();
    // Old users -> one inactive "Old system" user that owns history (old passwords cannot be converted).
    const oldUser = run(
      db,
      "INSERT INTO users(username, full_name, password_hash, role, active, created_at) VALUES ('oldsystem', 'Old system', ?, 'cashier', 0, ?)",
      hashPassword(crypto.randomUUID()),
      at,
    ).id;

    // ---- suppliers (keep ids) ----
    for (const s of T('supplier')) {
      run(
        db,
        'INSERT INTO suppliers(id, code, name, phone, credit_days, credit_limit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        num(s.supplier_id), str(s.supplier_code), str(s.supplier_name) ?? `Supplier ${s.supplier_id}`, str(s.supplier_tel_no),
        num(s.supplier_credit_period), cents(s.supplier_credit_limit), at,
      );
    }
    report.suppliers = T('supplier').length;
    const supplierByName = new Map(all(db, 'SELECT id, name FROM suppliers').map((s) => [String(s.name).toLowerCase(), s.id as number]));

    // ---- customers (id 1 in the old system is the walk-in "cash customer") ----
    let custCount = 0;
    for (const c of T('customer')) {
      if (num(c.customer_id) === 1) continue;
      const name = [c.customer_title, c.customer_name, c.customer_middle_name, c.customer_last_name].map(str).filter(Boolean).join(' ');
      run(
        db,
        'INSERT INTO customers(id, code, name, phone, email, address, nic, credit_limit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        num(c.customer_id), str(c.customer_code), name || `Customer ${c.customer_id}`, str(c.customer_tel_no) ?? str(c.customer_contact_home),
        str(c.customer_email), str(c.customer_address), str(c.customer_nic), cents(c.customer_credit_limit), at,
      );
      custCount++;
    }
    report.customers = custCount;
    const customerIds = new Set(all(db, 'SELECT id FROM customers').map((c) => c.id as number));

    // ---- categories + items (product id = variant id = old item code) ----
    const catId = new Map<string, number>();
    for (const it of T('item')) {
      const name = str(it.item_category);
      if (name && !catId.has(name.toLowerCase())) catId.set(name.toLowerCase(), run(db, 'INSERT INTO categories(name) VALUES (?)', name).id);
    }
    const usedBarcodes = new Set<string>();
    let maxCode = 0;
    for (const it of T('item')) {
      const code = num(it.item_code);
      maxCode = Math.max(maxCode, code);
      const supplierId = supplierByName.get(String(it.item_supplier ?? '').trim().toLowerCase()) ?? null;
      const maxDisc = num(it.item_max_discount) > 0 ? num(it.item_max_discount) : null;
      run(
        db,
        `INSERT INTO products(id, name, name_si, category_id, brand, supplier_id, max_discount_pct, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        code, str(it.item_name_en) ?? `Item ${code}`, str(it.item_name_sin), catId.get(String(it.item_category ?? '').trim().toLowerCase()) ?? null,
        str(it.item_publisher), supplierId, maxDisc, at, at,
      );
      let barcode = str(it.item_barcode) ?? String(code);
      if (usedBarcodes.has(barcode)) barcode = String(code);
      usedBarcodes.add(barcode);
      run(
        db,
        `INSERT INTO variants(id, product_id, sku, barcode, cost_price, sell_price, reorder_level, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        code, code, String(code), barcode, cents(it.item_purchase_price), cents(it.item_retail_price), num(it.item_low_limit), at, at,
      );
    }
    report.items = T('item').length;
    const variantIds = new Set(all(db, 'SELECT id FROM variants').map((v) => v.id as number));

    // ---- invoices -> sales (history; all old bills were cash) ----
    const linesByInvoice = new Map<number, DumpRow[]>();
    for (const d of T('invoice_detail')) {
      const k = num(d.invoice_detail_invoice_no);
      if (!linesByInvoice.has(k)) linesByInvoice.set(k, []);
      linesByInvoice.get(k)!.push(d);
    }
    let skippedLines = 0;
    for (const inv of T('invoice')) {
      const no = num(inv.invoice_no);
      const rate = num(inv.invoice_discount_rate);
      const lines = (linesByInvoice.get(no) ?? [])
        .filter((d) => variantIds.has(num(d.invoice_detail_item_code)) || (skippedLines++, false))
        .map((d) => {
          const sign = num(d.invoice_detail_type) === 0 ? -1 : 1;
          const qty = sign * num(d.invoice_detail_qty);
          const price = cents(d.invoice_detail_unit_price);
          const gross = Math.round(qty * price);
          const disc = sign > 0 ? Math.round((gross * num(d.invoice_detail_discount_rate)) / 100) : 0;
          return { d, qty, price, disc, lineTotal: gross - disc };
        });
      const subtotal = lines.reduce((a, l) => a + l.lineTotal, 0);
      const salesBase = lines.filter((l) => l.qty > 0).reduce((a, l) => a + l.lineTotal, 0);
      const billDiscount = Math.min(Math.max(0, Math.round((cents(inv.invoice_total) * rate) / 100)), Math.max(0, salesBase));
      const total = subtotal - billDiscount;
      const custId = customerIds.has(num(inv.invoice_cust_id)) ? num(inv.invoice_cust_id) : null;
      const saleAt = `${inv.invoice_date} ${inv.invoice_time ?? '00:00:00'}`;
      const saleId = run(
        db,
        `INSERT INTO sales(invoice_no, at, user_id, counter, customer_id, subtotal, line_discount, bill_discount, total, tendered, change_due, on_account, imported)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1)`,
        String(no), saleAt, oldUser, `Old counter ${inv.invoice_machine_id ?? 1}`, custId, subtotal,
        lines.reduce((a, l) => a + l.disc, 0), billDiscount, total, Math.max(total, 0),
      ).id;
      for (const l of lines) {
        run(
          db,
          `INSERT INTO sale_items(sale_id, variant_id, description, qty, unit_price, discount, line_total, unit_cost, restock)
           VALUES (?, ?, (SELECT name FROM products WHERE id = ?), ?, ?, ?, ?, ?, 1)`,
          saleId, num(l.d.invoice_detail_item_code), num(l.d.invoice_detail_item_code), l.qty, l.price, l.disc, l.lineTotal, cents(l.d.invoice_detail_purchase_price),
        );
      }
      const card = Math.min(cents(inv.invoice_card_pay), Math.max(total, 0));
      const cheque = Math.min(cents(inv.invoice_cheque_pay), Math.max(total - card, 0));
      const cash = total - card - cheque;
      if (cash) run(db, "INSERT INTO payments(sale_id, method, amount) VALUES (?, 'cash', ?)", saleId, cash);
      if (card) run(db, "INSERT INTO payments(sale_id, method, amount) VALUES (?, 'card', ?)", saleId, card);
      if (cheque) run(db, "INSERT INTO payments(sale_id, method, amount) VALUES (?, 'cheque', ?)", saleId, cheque);
    }
    report.invoices = T('invoice').length;
    report.invoice_lines_skipped = skippedLines;

    // ---- GRNs -> purchases ----
    const grnInvoiceNo = new Map(T('grn_data').map((g) => [num(g.grn_data_grn_id), str(g.grn_data_grn_preview_id)]));
    const detailsByGrn = new Map<number, DumpRow[]>();
    for (const d of T('grn_detail')) {
      const k = num(d.grn_detail_grn_id);
      if (!detailsByGrn.has(k)) detailsByGrn.set(k, []);
      detailsByGrn.get(k)!.push(d);
    }
    const purchaseIdByGrn = new Map<number, number>();
    let skippedGrnLines = 0;
    for (const g of T('grn')) {
      const gid = num(g.grn_id);
      const subtotal = cents(g.grn_total);
      const total = Math.round((subtotal * (100 - num(g.grn_discount))) / 100);
      const pid = run(
        db,
        `INSERT INTO purchases(grn_no, supplier_id, supplier_invoice_no, date, at, user_id, subtotal, discount, total, imported)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        `OLD-${gid}`, num(g.grn_sup_id), grnInvoiceNo.get(gid) ?? null, String(g.grn_date), `${g.grn_date} ${g.grn_time ?? '00:00:00'}`,
        oldUser, subtotal, subtotal - total, total,
      ).id;
      purchaseIdByGrn.set(gid, pid);
      for (const d of detailsByGrn.get(gid) ?? []) {
        const qty = num(d.grn_detail_qty);
        if (qty <= 0 || !variantIds.has(num(d.grn_detail_item_code))) {
          skippedGrnLines++;
          continue;
        }
        const cost = cents(d.grn_detail_pur_unit_price);
        run(db, 'INSERT INTO purchase_items(purchase_id, variant_id, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?)', pid, num(d.grn_detail_item_code), qty, cost, Math.round(qty * cost));
      }
    }
    report.grns = T('grn').length;
    report.grn_lines_skipped = skippedGrnLines;

    // ---- supplier payments ----
    const today = at.slice(0, 10);
    let spCount = 0;
    for (const p of T('supplier_payment')) {
      const amount = cents(p.supplier_payment_amount);
      if (amount <= 0) continue;
      const type = num(p.supplier_payment_type);
      const method = type === 2 ? 'cheque' : type === 3 ? 'bank' : 'cash';
      const date = str(p.supplier_payment_effective_date) ?? today;
      run(
        db,
        `INSERT INTO supplier_payments(supplier_id, purchase_id, at, amount, method, reference, bank, cheque_date, cheque_status, user_id, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        num(p.supplier_payment_supplier_id), purchaseIdByGrn.get(num(p.supplier_payment_grn_id)) ?? null, `${date} 00:00:00`, amount, method,
        method === 'cash' ? null : str(p.supplier_payment_detail), str(p.supplier_payment_bank),
        method === 'cheque' ? date : null, method === 'cheque' ? (date <= today ? 'cleared' : 'pending') : null, oldUser, str(p.supplier_payment_note),
      );
      spCount++;
    }
    report.supplier_payments = spCount;

    // ---- supplier returns ----
    const srItems = new Map<number, DumpRow[]>();
    for (const d of T('supplier_return_detail')) {
      const k = num(d.supplier_return_detail_supplier_return_id);
      if (!srItems.has(k)) srItems.set(k, []);
      srItems.get(k)!.push(d);
    }
    for (const r of T('supplier_return')) {
      const rid = run(
        db,
        'INSERT INTO supplier_returns(supplier_id, at, user_id, total, note) VALUES (?, ?, ?, ?, ?)',
        num(r.supplier_return_sup_id), `${r.supplier_return_date} 00:00:00`, oldUser, cents(r.supplier_return_total), str(r.supplier_return_note),
      ).id;
      for (const d of srItems.get(num(r.supplier_return_id)) ?? []) {
        if (num(d.supplier_return_detail_qty) <= 0 || !variantIds.has(num(d.supplier_return_detail_item_code))) continue;
        const cost = cents(d.supplier_return_detail_pur_unit_price);
        run(
          db,
          'INSERT INTO supplier_return_items(return_id, variant_id, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?)',
          rid, num(d.supplier_return_detail_item_code), num(d.supplier_return_detail_qty), cost, Math.round(num(d.supplier_return_detail_qty) * cost),
        );
      }
    }
    report.supplier_returns = T('supplier_return').length;

    // ---- current stock, calculated like the old current_stock view ----
    const stock = new Map<number, number>();
    const add = (code: unknown, q: number) => stock.set(num(code), (stock.get(num(code)) ?? 0) + q);
    for (const r of T('stock_balance')) add(r.stock_balance_item_code, num(r.stock_balance_qty));
    for (const r of T('grn_detail')) add(r.grn_detail_item_code, num(r.grn_detail_qty));
    for (const r of T('invoice_detail')) add(r.invoice_detail_item_code, num(r.invoice_detail_type) === 0 ? num(r.invoice_detail_qty) : -num(r.invoice_detail_qty));
    for (const r of T('supplier_return_detail')) add(r.supplier_return_detail_item_code, -num(r.supplier_return_detail_qty));
    for (const r of T('customer_return_detail')) add(r.customer_return_detail_item_code, num(r.customer_return_detail_type) === 1 ? num(r.customer_return_detail_qty) : -num(r.customer_return_detail_qty));
    let negative = 0;
    for (const [code, qty] of stock) {
      if (!variantIds.has(code) || Math.abs(qty) < 1e-9) continue;
      if (qty < 0) negative++;
      const cost = get(db, 'SELECT cost_price FROM variants WHERE id = ?', code)!.cost_price;
      moveStock(db, { variantId: code, qty: Math.round(qty * 1000) / 1000, type: 'opening', unitCost: cost, userId: oldUser, note: 'Stock carried over from old system', at });
    }
    report.items_with_negative_stock = negative;

    // ---- numbering ----
    if (Number(getSetting(db, 'next_sku')) <= maxCode) setSetting(db, 'next_sku', String(maxCode + 1));
    run(db, "INSERT INTO audit_log(at, action, entity, details) VALUES (?, 'import_old_system', 'system', ?)", at, JSON.stringify(report));
  });

  return report;
}

const db = openDb();
const tables = parseDump(fs.readFileSync(file, 'utf8'));
const report = importOld(db, tables);
console.log('Import finished:');
console.table(report);
const owing = all(db, 'SELECT id, name FROM suppliers').map((s) => ({ supplier: s.name, balance: supplierBalance(db, s.id) / 100 })).filter((x) => Math.abs(x.balance) > 0.001);
console.log(`Suppliers with an outstanding balance: ${owing.length}`);
console.table(owing.slice(0, 15));
db.close();
