-- Section D rules enforced in the database as well as in the repositories, so a bug in app
-- code cannot over-serialise a line, rewrite a locked batch or edit the audit trail.

-- Counting live serials per line is the hottest query in the app.
CREATE INDEX ix_serial_numbers_line_live ON serial_numbers (order_line_id) WHERE voided_at IS NULL;
CREATE INDEX ix_serial_numbers_batch_live ON serial_numbers (batch_id) WHERE voided_at IS NULL;
-- Covers the per-order quantity totals in the orders list without touching the table.
CREATE INDEX ix_order_lines_order_totals ON order_lines (order_id, product_id, qty_ordered);
CREATE INDEX ix_serial_batches_order_id ON serial_batches (order_id, batch_number);
CREATE INDEX ix_order_lines_ps_reference ON order_lines (ps_reference);
CREATE INDEX ix_order_lines_ps_supplier_reference ON order_lines (ps_supplier_reference);
CREATE UNIQUE INDEX ux_document_exports_number_format ON document_exports (doc_number, format);

-- Serials ---------------------------------------------------------------------------------

CREATE TRIGGER tr_serial_insert_rules
BEFORE INSERT ON serial_numbers
BEGIN
  SELECT RAISE(ABORT, 'batch is locked')
  WHERE (SELECT locked_at FROM serial_batches WHERE id = NEW.batch_id) IS NOT NULL;

  SELECT RAISE(ABORT, 'batch and line belong to different orders')
  WHERE (SELECT order_id FROM serial_batches WHERE id = NEW.batch_id)
     <> (SELECT order_id FROM order_lines WHERE id = NEW.order_line_id);

  SELECT RAISE(ABORT, 'product is quantity only')
  WHERE (SELECT p.requires_serial FROM order_lines l JOIN products p ON p.id = l.product_id
         WHERE l.id = NEW.order_line_id) = 0;

  SELECT RAISE(ABORT, 'line is full')
  WHERE NEW.voided_at IS NULL
    AND (SELECT COUNT(*) FROM serial_numbers WHERE order_line_id = NEW.order_line_id AND voided_at IS NULL)
     >= (SELECT qty_ordered FROM order_lines WHERE id = NEW.order_line_id);
END;

-- The only change allowed to a serial record is voiding it, once.
CREATE TRIGGER tr_serial_update_rules
BEFORE UPDATE ON serial_numbers
BEGIN
  SELECT RAISE(ABORT, 'serial records cannot be edited, only voided')
  WHERE NEW.id IS NOT OLD.id
     OR NEW.batch_id IS NOT OLD.batch_id
     OR NEW.order_line_id IS NOT OLD.order_line_id
     OR NEW.serial IS NOT OLD.serial
     OR NEW.scanned_at IS NOT OLD.scanned_at
     OR NEW.entry_method IS NOT OLD.entry_method
     OR NEW.pc_id IS NOT OLD.pc_id
     OR OLD.voided_at IS NOT NULL;
END;

CREATE TRIGGER tr_serial_delete_rules
BEFORE DELETE ON serial_numbers
BEGIN
  SELECT RAISE(ABORT, 'batch is locked: void the serial instead')
  WHERE (SELECT locked_at FROM serial_batches WHERE id = OLD.batch_id) IS NOT NULL;
END;

-- Batches ---------------------------------------------------------------------------------

CREATE TRIGGER tr_batch_update_rules
BEFORE UPDATE ON serial_batches
BEGIN
  SELECT RAISE(ABORT, 'a locked batch stays locked')
  WHERE OLD.locked_at IS NOT NULL AND NEW.locked_at IS NOT OLD.locked_at;

  SELECT RAISE(ABORT, 'batch is locked')
  WHERE OLD.locked_at IS NOT NULL
    AND (NEW.stock_ref IS NOT OLD.stock_ref OR NEW.notes IS NOT OLD.notes
         OR NEW.finished_at IS NOT OLD.finished_at OR NEW.captured_by IS NOT OLD.captured_by);

  SELECT RAISE(ABORT, 'batch identity cannot change')
  WHERE NEW.order_id IS NOT OLD.order_id
     OR NEW.batch_number IS NOT OLD.batch_number
     OR NEW.serialised_at IS NOT OLD.serialised_at;
END;

CREATE TRIGGER tr_batch_delete_rules
BEFORE DELETE ON serial_batches
BEGIN
  SELECT RAISE(ABORT, 'batch has serials')
  WHERE EXISTS (SELECT 1 FROM serial_numbers WHERE batch_id = OLD.id);
  SELECT RAISE(ABORT, 'batch is locked')
  WHERE OLD.locked_at IS NOT NULL;
END;

-- Order lines -----------------------------------------------------------------------------

CREATE TRIGGER tr_line_qty_rules
BEFORE UPDATE OF qty_ordered, product_id, order_id ON order_lines
BEGIN
  SELECT RAISE(ABORT, 'quantity is below the serials already captured')
  WHERE NEW.qty_ordered < (SELECT COUNT(*) FROM serial_numbers WHERE order_line_id = OLD.id AND voided_at IS NULL);

  SELECT RAISE(ABORT, 'line has serials: product and order cannot change')
  WHERE (NEW.product_id IS NOT OLD.product_id OR NEW.order_id IS NOT OLD.order_id)
    AND EXISTS (SELECT 1 FROM serial_numbers WHERE order_line_id = OLD.id);
END;

-- Audit log is append-only -----------------------------------------------------------------

CREATE TRIGGER tr_audit_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;

CREATE TRIGGER tr_audit_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;

-- Derived quantities and status -------------------------------------------------------------

CREATE VIEW v_line_progress AS
SELECT
  l.id               AS line_id,
  l.order_id         AS order_id,
  l.position         AS position,
  l.product_id       AS product_id,
  p.reference        AS reference,
  l.ps_reference     AS ps_reference,
  l.ps_supplier_reference AS ps_supplier_reference,
  l.description_as_ordered AS description,
  p.source           AS product_source,
  l.qty_ordered      AS ordered,
  p.requires_serial  AS requires_serial,
  (SELECT COUNT(*) FROM serial_numbers s WHERE s.order_line_id = l.id AND s.voided_at IS NULL) AS serialised
FROM order_lines l
JOIN products p ON p.id = l.product_id;

CREATE VIEW v_order_progress AS
SELECT
  o.id AS order_id,
  COALESCE(SUM(CASE WHEN lp.requires_serial = 1 THEN lp.ordered END), 0) AS serial_units,
  COALESCE(SUM(CASE WHEN lp.requires_serial = 1 THEN lp.serialised END), 0) AS serialised,
  COALESCE(SUM(CASE WHEN lp.requires_serial = 1 THEN lp.ordered - lp.serialised END), 0) AS outstanding,
  COUNT(lp.line_id) AS line_count
FROM orders o
LEFT JOIN v_line_progress lp ON lp.order_id = o.id
GROUP BY o.id;
