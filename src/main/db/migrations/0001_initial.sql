-- Initial schema. All timestamps are UTC ISO 8601 text. All ids are UUID v7 text.
-- pc_id records which PC created the row, so data from several PCs can be merged later.
-- Quantities (serialised, outstanding) and order status are derived in queries, never stored.

CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL
) STRICT;

CREATE TABLE customers (
  id              TEXT PRIMARY KEY,
  pc_id           TEXT NOT NULL,
  company         TEXT NOT NULL,
  contact_person  TEXT,
  email           TEXT,
  phone           TEXT,
  vat_number      TEXT,
  address         TEXT,
  notes           TEXT,
  anonymised_at   TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
) STRICT;

CREATE INDEX ix_customers_company ON customers (company COLLATE NOCASE);

CREATE TABLE products (
  id                    TEXT PRIMARY KEY,
  pc_id                 TEXT NOT NULL,
  reference             TEXT NOT NULL UNIQUE CHECK (reference = upper(trim(reference)) AND reference <> ''),
  description           TEXT NOT NULL,
  section               TEXT,
  list_price_zar_cents  INTEGER CHECK (list_price_zar_cents IS NULL OR list_price_zar_cents >= 0),
  pricelist_edition     TEXT,
  requires_serial       INTEGER NOT NULL CHECK (requires_serial IN (0, 1)),
  active                INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  source                TEXT NOT NULL CHECK (source IN ('pricelist', 'manual', 'order-import')),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
) STRICT;

CREATE INDEX ix_products_description ON products (description COLLATE NOCASE);

CREATE TABLE pricelist_imports (
  id                 TEXT PRIMARY KEY,
  pc_id              TEXT NOT NULL,
  file_name          TEXT NOT NULL,
  file_sha256        TEXT NOT NULL,
  edition            TEXT,
  pages              INTEGER NOT NULL,
  rows_read          INTEGER NOT NULL,
  merged_duplicates  INTEGER NOT NULL,
  skipped            INTEGER NOT NULL,
  added              INTEGER NOT NULL,
  changed            INTEGER NOT NULL,
  deactivated        INTEGER NOT NULL,
  decisions_json     TEXT NOT NULL,
  applied_at         TEXT NOT NULL,
  applied_by         TEXT NOT NULL
) STRICT;

CREATE TABLE orders (
  id                  TEXT PRIMARY KEY,
  pc_id               TEXT NOT NULL,
  ps_order_id         TEXT,
  ps_reference        TEXT,
  invoice_no          TEXT,
  delivery_slip_no    TEXT,
  customer_po         TEXT,
  customer_id         TEXT REFERENCES customers (id),
  order_date          TEXT,
  ps_private_note     TEXT,
  notes               TEXT,
  source              TEXT NOT NULL CHECK (source IN ('pdf-import', 'manual')),
  source_file_sha256  TEXT,
  cancelled_at        TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX ux_orders_ps_order_id ON orders (ps_order_id) WHERE ps_order_id IS NOT NULL;
CREATE INDEX ix_orders_ps_reference ON orders (ps_reference);
CREATE INDEX ix_orders_invoice_no ON orders (invoice_no);
CREATE INDEX ix_orders_customer_id ON orders (customer_id);
CREATE INDEX ix_orders_order_date ON orders (order_date);

CREATE TABLE order_lines (
  id                      TEXT PRIMARY KEY,
  pc_id                   TEXT NOT NULL,
  order_id                TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id              TEXT NOT NULL REFERENCES products (id),
  ps_reference            TEXT,
  ps_supplier_reference   TEXT,
  description_as_ordered  TEXT NOT NULL,
  qty_ordered             INTEGER NOT NULL CHECK (qty_ordered > 0),
  position                INTEGER NOT NULL,
  line_note               TEXT,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL
) STRICT;

CREATE INDEX ix_order_lines_order_id ON order_lines (order_id, position);
CREATE INDEX ix_order_lines_product_id ON order_lines (product_id);

-- No ON DELETE CASCADE from orders: an order with batches cannot be deleted, only cancelled.
CREATE TABLE serial_batches (
  id             TEXT PRIMARY KEY,
  pc_id          TEXT NOT NULL,
  order_id       TEXT NOT NULL REFERENCES orders (id),
  batch_number   INTEGER NOT NULL CHECK (batch_number > 0),
  serialised_at  TEXT NOT NULL,
  captured_by    TEXT NOT NULL,
  stock_ref      TEXT,
  notes          TEXT,
  finished_at    TEXT,
  locked_at      TEXT,
  UNIQUE (order_id, batch_number)
) STRICT;

CREATE TABLE serial_numbers (
  id             TEXT PRIMARY KEY,
  pc_id          TEXT NOT NULL,
  batch_id       TEXT NOT NULL REFERENCES serial_batches (id),
  order_line_id  TEXT NOT NULL REFERENCES order_lines (id),
  serial         TEXT NOT NULL CHECK (serial = upper(trim(serial)) AND serial <> ''),
  scanned_at     TEXT NOT NULL,
  entry_method   TEXT NOT NULL CHECK (entry_method IN ('scan', 'typed', 'import')),
  voided_at      TEXT,
  void_reason    TEXT,
  CHECK ((voided_at IS NULL AND void_reason IS NULL) OR (voided_at IS NOT NULL AND void_reason IS NOT NULL AND trim(void_reason) <> ''))
) STRICT;

-- A serial may be on only one live record on this PC. Voided records keep their history.
CREATE UNIQUE INDEX ux_serial_numbers_live ON serial_numbers (serial) WHERE voided_at IS NULL;
CREATE INDEX ix_serial_numbers_serial ON serial_numbers (serial);
CREATE INDEX ix_serial_numbers_batch_id ON serial_numbers (batch_id, scanned_at);
CREATE INDEX ix_serial_numbers_order_line_id ON serial_numbers (order_line_id);

CREATE TABLE document_exports (
  id           TEXT PRIMARY KEY,
  pc_id        TEXT NOT NULL,
  order_id     TEXT NOT NULL REFERENCES orders (id),
  batch_id     TEXT REFERENCES serial_batches (id),
  doc_type     TEXT NOT NULL,
  format       TEXT NOT NULL CHECK (format IN ('pdf', 'docx', 'csv', 'xlsx')),
  doc_number   TEXT NOT NULL,
  file_path    TEXT NOT NULL,
  exported_at  TEXT NOT NULL,
  exported_by  TEXT NOT NULL
) STRICT;

CREATE INDEX ix_document_exports_order_id ON document_exports (order_id, exported_at);

CREATE TABLE audit_log (
  id           TEXT PRIMARY KEY,
  pc_id        TEXT NOT NULL,
  entity       TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  action       TEXT NOT NULL,
  before_json  TEXT,
  after_json   TEXT,
  user         TEXT NOT NULL,
  at           TEXT NOT NULL
) STRICT;

CREATE INDEX ix_audit_log_entity ON audit_log (entity, entity_id, at);
