-- Events unified billing foundation.
-- Does not modify existing orders, payments, products or stock.

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT 'Events',
  legal_name TEXT NOT NULL DEFAULT '',
  parent_brand TEXT NOT NULL DEFAULT 'Buddies & Bites',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  logo_url TEXT NOT NULL DEFAULT '',
  invoice_header TEXT NOT NULL DEFAULT '',
  invoice_footer TEXT NOT NULL DEFAULT '',
  invoice_prefix TEXT NOT NULL DEFAULT 'EV',
  next_invoice_no INTEGER NOT NULL DEFAULT 1 CHECK (next_invoice_no > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS billing_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_store_id TEXT NOT NULL REFERENCES stores(id),
  pos_gst_enabled INTEGER NOT NULL DEFAULT 0 CHECK (pos_gst_enabled IN (0,1)),
  seller_gstin TEXT NOT NULL DEFAULT '',
  gst_activated_at TEXT NOT NULL DEFAULT '',
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('ONLINE','POS')),
  online_order_id TEXT UNIQUE REFERENCES orders(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  invoice_no TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  invoice_mode TEXT NOT NULL CHECK (
    invoice_mode IN ('ONLINE_GST_CALCULATED','POS_NON_GST','GST_TAX_INVOICE')
  ),
  customer_id TEXT REFERENCES users(id),
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_address TEXT NOT NULL DEFAULT '',
  customer_gstin TEXT NOT NULL DEFAULT '',
  subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
  taxable REAL NOT NULL DEFAULT 0 CHECK (taxable >= 0),
  gst_amount REAL NOT NULL DEFAULT 0 CHECK (gst_amount >= 0),
  total REAL NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid REAL NOT NULL DEFAULT 0 CHECK (paid >= 0),
  due REAL NOT NULL DEFAULT 0 CHECK (due >= 0),
  payment_status TEXT NOT NULL DEFAULT 'UNPAID'
    CHECK (payment_status IN ('UNPAID','PARTIAL','PAID')),
  status TEXT NOT NULL DEFAULT 'COMPLETED'
    CHECK (status IN ('COMPLETED','CANCELLED','PARTIALLY_RETURNED','RETURNED')),
  store_name_snapshot TEXT NOT NULL DEFAULT '',
  store_legal_name_snapshot TEXT NOT NULL DEFAULT '',
  store_parent_brand_snapshot TEXT NOT NULL DEFAULT '',
  store_address_snapshot TEXT NOT NULL DEFAULT '',
  store_phone_snapshot TEXT NOT NULL DEFAULT '',
  store_email_snapshot TEXT NOT NULL DEFAULT '',
  store_gstin_snapshot TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE(store_id, invoice_no)
);

CREATE TABLE IF NOT EXISTS sale_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  product_id INTEGER REFERENCES products(id),
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_rate REAL NOT NULL CHECK (unit_rate >= 0),
  discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_rate REAL NOT NULL DEFAULT 0 CHECK (tax_rate >= 0),
  taxable REAL NOT NULL CHECK (taxable >= 0),
  tax_amount REAL NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  line_total REAL NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE IF NOT EXISTS sale_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (
    method IN ('CASH','UPI','CARD','ONLINE','OTHER')
  ),
  reference TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id TEXT NOT NULL REFERENCES stores(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  sale_id TEXT REFERENCES sales(id),
  movement_type TEXT NOT NULL CHECK (
    movement_type IN ('OPENING','PURCHASE','POS_SALE','ONLINE_SALE','RETURN','ADJUSTMENT')
  ),
  quantity INTEGER NOT NULL CHECK (quantity <> 0),
  note TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sale_returns (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  product_id INTEGER REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  refund_amount REAL NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  reason TEXT NOT NULL DEFAULT '',
  restock INTEGER NOT NULL DEFAULT 0 CHECK (restock IN (0,1)),
  created TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_date
ON sales(invoice_date, created);

CREATE INDEX IF NOT EXISTS idx_sales_store_date
ON sales(store_id, invoice_date);

CREATE INDEX IF NOT EXISTS idx_sales_customer
ON sales(customer_id, customer_phone);

CREATE INDEX IF NOT EXISTS idx_sales_source
ON sales(source, created);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale
ON sale_items(sale_id);

CREATE INDEX IF NOT EXISTS idx_sale_payments_sale
ON sale_payments(sale_id);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product
ON stock_movements(product_id, created);

CREATE INDEX IF NOT EXISTS idx_sale_returns_sale
ON sale_returns(sale_id);

-- Initial branch. Address and contact details remain editable in Admin.
INSERT OR IGNORE INTO stores (
  id, code, name, legal_name, parent_brand,
  address, phone, email, logo_url,
  invoice_header, invoice_footer,
  invoice_prefix, next_invoice_no, active,
  created, updated
)
VALUES (
  'STORE-001', 'MAIN', 'Events', '',
  'Buddies & Bites',
  '', '', '', '', '', '',
  'EV', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO billing_settings (
  id, default_store_id, pos_gst_enabled,
  seller_gstin, gst_activated_at, updated
)
VALUES (
  1, 'STORE-001', 0, '', '', CURRENT_TIMESTAMP
);