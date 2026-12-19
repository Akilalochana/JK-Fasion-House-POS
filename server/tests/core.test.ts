import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, run, get, now, type DB } from '../db.ts';
import { hashPassword, type AuthUser } from '../auth.ts';
import { createSale, voidSale } from '../services/sales.ts';
import { createPurchase, addSupplierPayment } from '../services/purchases.ts';
import { openShift, closeShift, shiftSummary } from '../services/shifts.ts';
import { customerBalance, supplierBalance } from '../services/balances.ts';
import { moveStock } from '../services/stock.ts';

function setup() {
  const db = openDb(':memory:');
  const mk = (username: string, role: string) =>
    run(db, 'INSERT INTO users(username, full_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', username, username, hashPassword('secret1'), role, now()).id;
  const users = {
    admin: { id: mk('admin', 'admin'), username: 'admin', full_name: 'admin', role: 'admin', counter: 'C1', must_change_password: 0 } as AuthUser,
    manager: { id: mk('manager', 'manager'), username: 'manager', full_name: 'manager', role: 'manager', counter: 'C1', must_change_password: 0 } as AuthUser,
    cashier: { id: mk('cashier', 'cashier'), username: 'cashier', full_name: 'cashier', role: 'cashier', counter: 'C1', must_change_password: 0 } as AuthUser,
  };
  const pid = run(db, "INSERT INTO products(name, created_at, updated_at) VALUES ('Frock', ?, ?)", now(), now()).id;
  const variant = (sku: string, price: number, cost: number, qty: number) => {
    const id = run(
      db,
      'INSERT INTO variants(product_id, sku, barcode, size, cost_price, sell_price, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      pid, sku, sku, 'M', cost, price, now(), now(),
    ).id;
    if (qty) moveStock(db, { variantId: id, qty, type: 'opening', userId: users.admin.id });
    return id;
  };
  const a = variant('A1', 100000, 60000, 10); // Rs 1000, cost 600
  const b = variant('B1', 50000, 20000, 5); // Rs 500, cost 200
  openShift(db, users.cashier, 500000); // Rs 5000 float
  return { db, users, a, b };
}

const stock = (db: DB, id: number) => get(db, 'SELECT stock_qty FROM variants WHERE id = ?', id)!.stock_qty;

test('cash sale: totals, change, stock and net cash payment', () => {
  const { db, users, a, b } = setup();
  const s = createSale(db, users.cashier, {
    items: [{ variantId: a, qty: 2 }, { variantId: b, qty: 1, discount: 5000 }],
    payments: [{ method: 'cash', amount: 300000 }],
  });
  assert.equal(s.subtotal, 245000);
  assert.equal(s.total, 245000);
  assert.equal(s.change_due, 55000);
  assert.equal(s.payments.length, 1);
  assert.equal(s.payments[0].amount, 245000); // drawer keeps only the bill amount
  assert.equal(stock(db, a), 8);
  assert.equal(stock(db, b), 4);
  assert.match(s.invoice_no, /^INV0+1$/);
});

test('short payment is rejected unless charged to a customer account', () => {
  const { db, users, a } = setup();
  assert.throws(() => createSale(db, users.cashier, { items: [{ variantId: a, qty: 1 }], payments: [{ method: 'cash', amount: 50000 }] }), /short/);
  assert.throws(() => createSale(db, users.cashier, { items: [{ variantId: a, qty: 1 }], payments: [{ method: 'card', amount: 200000 }] }), /cannot be more/);
});

test('cashier discount over limit needs manager approval', () => {
  const { db, users, a } = setup();
  const big = { items: [{ variantId: a, qty: 1 }], billDiscount: 20000, payments: [{ method: 'cash' as const, amount: 80000 }] };
  assert.throws(() => createSale(db, users.cashier, big), (e: any) => e.code === 'APPROVAL_REQUIRED');
  assert.throws(() => createSale(db, users.cashier, { ...big, approval: { username: 'manager', password: 'wrong' } }), (e: any) => e.code === 'APPROVAL_REQUIRED');
  assert.throws(() => createSale(db, users.cashier, { ...big, approval: { username: 'cashier', password: 'secret1' } }), (e: any) => e.code === 'APPROVAL_REQUIRED');
  const s = createSale(db, users.cashier, { ...big, approval: { username: 'manager', password: 'secret1' } });
  assert.equal(s.total, 80000);
  assert.equal(s.approved_by, users.manager.id);
  // within 10% is fine without approval
  assert.equal(createSale(db, users.cashier, { ...big, billDiscount: 10000, payments: [{ method: 'cash', amount: 90000 }] }).total, 90000);
});

test('return with receipt refunds the discounted price, limits qty, issues and redeems a credit note', () => {
  const { db, users, a, b } = setup();
  // Rs 1000 + Rs 1000 with Rs 200 bill discount (10%) -> each unit really cost Rs 900
  const s1 = createSale(db, users.cashier, { items: [{ variantId: a, qty: 2 }], billDiscount: 20000, payments: [{ method: 'cash', amount: 180000 }] });
  const lineId = s1.items[0].id;
  const r = createSale(db, users.cashier, { items: [{ variantId: a, qty: -1, returnOfItemId: lineId }], refundMethod: 'credit_note' });
  assert.equal(r.total, -90000);
  assert.equal(r.creditNotes.length, 1);
  assert.equal(r.creditNotes[0].amount, 90000);
  assert.equal(stock(db, a), 9);
  // only 1 left to return
  assert.throws(() => createSale(db, users.cashier, { items: [{ variantId: a, qty: -2, returnOfItemId: lineId }] }), /only 1/);
  // redeem the credit note on a new bill
  const code = r.creditNotes[0].code;
  const s2 = createSale(db, users.cashier, { items: [{ variantId: b, qty: 1 }], payments: [{ method: 'credit_note', amount: 50000, reference: code }] });
  assert.equal(s2.total, 50000);
  assert.equal(get(db, 'SELECT balance FROM credit_notes WHERE code = ?', code)!.balance, 40000);
  // damaged return: no restock
  createSale(db, users.cashier, { items: [{ variantId: a, qty: -1, returnOfItemId: lineId, restock: false }] });
  assert.equal(stock(db, a), 9);
});

test('return without receipt needs approval', () => {
  const { db, users, a } = setup();
  assert.throws(() => createSale(db, users.cashier, { items: [{ variantId: a, qty: -1 }] }), (e: any) => e.code === 'APPROVAL_REQUIRED');
  const r = createSale(db, users.manager, { items: [{ variantId: a, qty: -1 }], refundMethod: 'cash' });
  assert.equal(r.total, -100000);
  assert.equal(r.payments[0].amount, -100000);
});

test('void restores stock and credit notes; blocked after a return', () => {
  const { db, users, a, b } = setup();
  const s = createSale(db, users.cashier, { items: [{ variantId: a, qty: 3 }], payments: [{ method: 'cash', amount: 300000 }] });
  assert.throws(() => voidSale(db, users.cashier, s.id, 'mistake'), /manager/);
  const ret = createSale(db, users.cashier, { items: [{ variantId: a, qty: -1, returnOfItemId: s.items[0].id }] });
  assert.throws(() => voidSale(db, users.manager, s.id, 'mistake'), /returned/);
  voidSale(db, users.manager, ret.id, 'test');
  voidSale(db, users.manager, s.id, 'wrong item');
  assert.equal(stock(db, a), 10);
  // voided sales are excluded from the shift
  const s2 = createSale(db, users.cashier, { items: [{ variantId: b, qty: 1 }], payments: [{ method: 'cash', amount: 50000 }] });
  assert.equal(shiftSummary(db, s2.shift_id).sales.net_sales, 50000);
});

test('credit sale, credit limit and customer payment', () => {
  const { db, users, a } = setup();
  const cid = run(db, "INSERT INTO customers(name, credit_limit, created_at) VALUES ('Nimal', 150000, ?)", now()).id;
  const s = createSale(db, users.cashier, { customerId: cid, items: [{ variantId: a, qty: 1 }], payments: [{ method: 'cash', amount: 20000 }], chargeToAccount: true });
  assert.equal(s.on_account, 80000);
  assert.equal(customerBalance(db, cid), 80000);
  // second credit bill would pass the limit (80k + 100k > 150k)
  assert.throws(() => createSale(db, users.cashier, { customerId: cid, items: [{ variantId: a, qty: 1 }], chargeToAccount: true }), (e: any) => e.code === 'APPROVAL_REQUIRED');
  run(db, 'INSERT INTO customer_payments(customer_id, at, amount, method, user_id) VALUES (?, ?, 30000, ?, ?)', cid, now(), 'cash', users.cashier.id);
  assert.equal(customerBalance(db, cid), 50000);
});

test('GRN: weighted average cost, discount spread, stock, supplier balance', () => {
  const { db, users, a } = setup();
  const sid = run(db, "INSERT INTO suppliers(name, created_at) VALUES ('ABC Textiles', ?)", now()).id;
  // 10 in stock @600. Receive 10 @ 800 with 10% GRN discount -> real cost 720 -> avg 660
  const p = createPurchase(db, users.manager, { supplierId: sid, items: [{ variantId: a, qty: 10, unitCost: 80000, sellPrice: 120000 }], discount: 80000 });
  assert.equal(p.total, 720000);
  assert.equal(stock(db, a), 20);
  const v = get(db, 'SELECT cost_price, sell_price FROM variants WHERE id = ?', a)!;
  assert.equal(v.cost_price, 66000);
  assert.equal(v.sell_price, 120000);
  assert.equal(supplierBalance(db, sid), 720000);
  addSupplierPayment(db, users.manager, sid, { amount: 200000, method: 'cheque', reference: '000123' });
  assert.equal(supplierBalance(db, sid), 520000);
  run(db, "UPDATE supplier_payments SET cheque_status = 'bounced'");
  assert.equal(supplierBalance(db, sid), 720000);
});

test('shift close: expected cash = float + cash sales - refunds', () => {
  const { db, users, a } = setup();
  createSale(db, users.cashier, { items: [{ variantId: a, qty: 1 }], payments: [{ method: 'cash', amount: 100000 }] });
  createSale(db, users.cashier, { items: [{ variantId: a, qty: 1 }], payments: [{ method: 'card', amount: 100000, reference: '1234' }] });
  createSale(db, users.manager, { items: [{ variantId: a, qty: -1 }], refundMethod: 'cash' });
  const out = closeShift(db, users.cashier, { denominations: { '500000': 1 } });
  assert.equal(out.expectedCash, 500000 + 100000 - 100000);
  assert.equal(out.shift.counted_cash, 500000);
  assert.throws(() => createSale(db, users.cashier, { items: [{ variantId: a, qty: 1 }], payments: [{ method: 'cash', amount: 100000 }] }), /No open shift/);
});
