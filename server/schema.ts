// Database schema. Design rules (fixing problems in the old system):
//  * Money is INTEGER cents. Quantities are REAL (supports 0.5 m of fabric etc.).
//  * Every relation has a FOREIGN KEY and NOTHING cascades on delete: master data is deactivated
//    (active = 0), never deleted, so sales history can never be wiped out.
//  * Stock is kept on the variant row AND every change is written to stock_movements (a ledger),
//    so stock is fast to read and every unit can be traced.
//  * Documents are never deleted; they are voided with a reason, by whom and when.

export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id                   INTEGER PRIMARY KEY,
  username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name            TEXT NOT NULL,
  password_hash        TEXT NOT NULL,
  role                 TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'cashier')),
  active               INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  counter    TEXT NOT NULL DEFAULT 'Counter 1',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id        INTEGER PRIMARY KEY,
  at        TEXT NOT NULL,
  user_id   INTEGER REFERENCES users(id),
  action    TEXT NOT NULL,
  entity    TEXT,
  entity_id INTEGER,
  details   TEXT
);
CREATE INDEX IF NOT EXISTS ix_audit_at ON audit_log(at);

CREATE TABLE IF NOT EXISTS categories (
  id     INTEGER PRIMARY KEY,
  name   TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS suppliers (
  id              INTEGER PRIMARY KEY,
  code            TEXT,
  name            TEXT NOT NULL,
  phone           TEXT,
  email           TEXT,
  address         TEXT,
  credit_days     INTEGER NOT NULL DEFAULT 0,
  credit_limit    INTEGER NOT NULL DEFAULT 0,
  opening_balance INTEGER NOT NULL DEFAULT 0,
  notes           TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id              INTEGER PRIMARY KEY,
  code            TEXT,
  name            TEXT NOT NULL,
  phone           TEXT,
  email           TEXT,
  address         TEXT,
  nic             TEXT,
  credit_limit    INTEGER NOT NULL DEFAULT 0,
  discount_pct    REAL NOT NULL DEFAULT 0,
  opening_balance INTEGER NOT NULL DEFAULT 0,
  notes           TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_customers_phone ON customers(phone);

CREATE TABLE IF NOT EXISTS products (
  id               INTEGER PRIMARY KEY,
  name             TEXT NOT NULL,
  name_si          TEXT,
  category_id      INTEGER REFERENCES categories(id),
  brand            TEXT,
  supplier_id      INTEGER REFERENCES suppliers(id),
  description      TEXT,
  max_discount_pct REAL,               -- NULL = use the shop default for cashiers
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS variants (
  id            INTEGER PRIMARY KEY,
  product_id    INTEGER NOT NULL REFERENCES products(id),
  sku           TEXT NOT NULL UNIQUE,
  barcode       TEXT UNIQUE,
  size          TEXT,
  color         TEXT,
  cost_price    INTEGER NOT NULL DEFAULT 0,   -- weighted average cost
  sell_price    INTEGER NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 0,
  stock_qty     REAL NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_variants_product ON variants(product_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id            INTEGER PRIMARY KEY,
  at            TEXT NOT NULL,
  variant_id    INTEGER NOT NULL REFERENCES variants(id),
  qty           REAL NOT NULL,                 -- + in, - out
  balance_after REAL NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('opening', 'purchase', 'sale', 'return', 'adjustment',
                  'supplier_return', 'sale_void', 'purchase_void')),
  ref_id        INTEGER,                       -- sale / purchase / supplier_return id
  unit_cost     INTEGER,
  user_id       INTEGER REFERENCES users(id),
  note          TEXT
);
CREATE INDEX IF NOT EXISTS ix_movements_variant ON stock_movements(variant_id, at);

CREATE TABLE IF NOT EXISTS shifts (
  id             INTEGER PRIMARY KEY,
  counter        TEXT NOT NULL,
  user_id        INTEGER NOT NULL REFERENCES users(id),
  opened_at      TEXT NOT NULL,
  opening_float  INTEGER NOT NULL DEFAULT 0,
  closed_at      TEXT,
  closed_by      INTEGER REFERENCES users(id),
  expected_cash  INTEGER,
  counted_cash   INTEGER,
  denominations  TEXT,
  note           TEXT,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_shifts_open_counter ON shifts(counter) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS sales (
  id             INTEGER PRIMARY KEY,
  invoice_no     TEXT NOT NULL UNIQUE,
  at             TEXT NOT NULL,
  user_id        INTEGER NOT NULL REFERENCES users(id),
  shift_id       INTEGER REFERENCES shifts(id),
  counter        TEXT,
  customer_id    INTEGER REFERENCES customers(id),
  subtotal       INTEGER NOT NULL,   -- sum of line totals (after line discounts)
  line_discount  INTEGER NOT NULL DEFAULT 0,
  bill_discount  INTEGER NOT NULL DEFAULT 0,
  total          INTEGER NOT NULL,   -- subtotal - bill_discount (negative for a net refund)
  tendered       INTEGER NOT NULL DEFAULT 0,
  change_due     INTEGER NOT NULL DEFAULT 0,
  on_account     INTEGER NOT NULL DEFAULT 0,  -- amount charged to (or credited to, if negative) the customer account
  note           TEXT,
  approved_by    INTEGER REFERENCES users(id),
  status         TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'void')),
  void_reason    TEXT,
  voided_by      INTEGER REFERENCES users(id),
  voided_at      TEXT,
  imported       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_sales_at ON sales(at);
CREATE INDEX IF NOT EXISTS ix_sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS ix_sales_shift ON sales(shift_id);

CREATE TABLE IF NOT EXISTS sale_items (
  id               INTEGER PRIMARY KEY,
  sale_id          INTEGER NOT NULL REFERENCES sales(id),
  variant_id       INTEGER NOT NULL REFERENCES variants(id),
  description      TEXT NOT NULL,
  qty              REAL NOT NULL,             -- negative = returned item
  unit_price       INTEGER NOT NULL,
  discount         INTEGER NOT NULL DEFAULT 0,
  line_total       INTEGER NOT NULL,
  unit_cost        INTEGER NOT NULL DEFAULT 0,
  return_of_item_id INTEGER REFERENCES sale_items(id),
  restock          INTEGER NOT NULL DEFAULT 1 -- 0 = returned damaged, not put back to stock
);
CREATE INDEX IF NOT EXISTS ix_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS ix_sale_items_variant ON sale_items(variant_id);
CREATE INDEX IF NOT EXISTS ix_sale_items_return_of ON sale_items(return_of_item_id);

CREATE TABLE IF NOT EXISTS credit_notes (
  id             INTEGER PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  customer_id    INTEGER REFERENCES customers(id),
  amount         INTEGER NOT NULL,
  balance        INTEGER NOT NULL,
  issued_sale_id INTEGER NOT NULL REFERENCES sales(id),
  issued_at      TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'void'))
);

CREATE TABLE IF NOT EXISTS payments (
  id             INTEGER PRIMARY KEY,
  sale_id        INTEGER NOT NULL REFERENCES sales(id),
  method         TEXT NOT NULL CHECK (method IN ('cash', 'card', 'cheque', 'bank', 'credit_note')),
  amount         INTEGER NOT NULL,   -- net amount kept (cash: after change). Negative = refund paid out.
  reference      TEXT,
  credit_note_id INTEGER REFERENCES credit_notes(id)
);
CREATE INDEX IF NOT EXISTS ix_payments_sale ON payments(sale_id);

CREATE TABLE IF NOT EXISTS customer_payments (
  id          INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  at          TEXT NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  method      TEXT NOT NULL CHECK (method IN ('cash', 'card', 'cheque', 'bank')),
  reference   TEXT,
  bank        TEXT,
  cheque_date TEXT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  shift_id    INTEGER REFERENCES shifts(id),
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'void'))
);
CREATE INDEX IF NOT EXISTS ix_customer_payments_customer ON customer_payments(customer_id);

CREATE TABLE IF NOT EXISTS purchases (
  id                  INTEGER PRIMARY KEY,
  grn_no              TEXT NOT NULL UNIQUE,
  supplier_id         INTEGER NOT NULL REFERENCES suppliers(id),
  supplier_invoice_no TEXT,
  date                TEXT NOT NULL,
  at                  TEXT NOT NULL,
  user_id             INTEGER NOT NULL REFERENCES users(id),
  subtotal            INTEGER NOT NULL,
  discount            INTEGER NOT NULL DEFAULT 0,
  total               INTEGER NOT NULL,
  note                TEXT,
  status              TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'void')),
  void_reason         TEXT,
  voided_by           INTEGER REFERENCES users(id),
  imported            INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_purchases_supplier ON purchases(supplier_id);

CREATE TABLE IF NOT EXISTS purchase_items (
  id          INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id),
  variant_id  INTEGER NOT NULL REFERENCES variants(id),
  qty         REAL NOT NULL CHECK (qty > 0),
  unit_cost   INTEGER NOT NULL,
  line_total  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_purchase_items_purchase ON purchase_items(purchase_id);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id            INTEGER PRIMARY KEY,
  supplier_id   INTEGER NOT NULL REFERENCES suppliers(id),
  purchase_id   INTEGER REFERENCES purchases(id),
  at            TEXT NOT NULL,
  amount        INTEGER NOT NULL CHECK (amount > 0),
  method        TEXT NOT NULL CHECK (method IN ('cash', 'cheque', 'bank')),
  reference     TEXT,
  bank          TEXT,
  cheque_date   TEXT,
  cheque_status TEXT CHECK (cheque_status IN ('pending', 'cleared', 'bounced')),
  from_drawer   INTEGER NOT NULL DEFAULT 0,
  shift_id      INTEGER REFERENCES shifts(id),
  user_id       INTEGER NOT NULL REFERENCES users(id),
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'void'))
);
CREATE INDEX IF NOT EXISTS ix_supplier_payments_supplier ON supplier_payments(supplier_id);

CREATE TABLE IF NOT EXISTS supplier_returns (
  id          INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  at          TEXT NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  total       INTEGER NOT NULL,
  note        TEXT
);

CREATE TABLE IF NOT EXISTS supplier_return_items (
  id         INTEGER PRIMARY KEY,
  return_id  INTEGER NOT NULL REFERENCES supplier_returns(id),
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  qty        REAL NOT NULL CHECK (qty > 0),
  unit_cost  INTEGER NOT NULL,
  line_total INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id          INTEGER PRIMARY KEY,
  date        TEXT NOT NULL,
  at          TEXT NOT NULL,
  category    TEXT NOT NULL,
  description TEXT,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  method      TEXT NOT NULL CHECK (method IN ('cash', 'card', 'cheque', 'bank')),
  from_drawer INTEGER NOT NULL DEFAULT 1,
  shift_id    INTEGER REFERENCES shifts(id),
  user_id     INTEGER NOT NULL REFERENCES users(id),
  status      TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'void'))
);

CREATE TABLE IF NOT EXISTS held_bills (
  id      INTEGER PRIMARY KEY,
  counter TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  at      TEXT NOT NULL,
  label   TEXT,
  data    TEXT NOT NULL
);
`;
