-- Units counted without a serial number. Some products carry no serial; the packer clicks
-- "No serial number" on the line and enters how many went into the batch. Every line, serial
-- tracked or not, now counts toward completing the order: live serials plus live counted units.
CREATE TABLE counted_units (
  id             TEXT PRIMARY KEY,
  pc_id          TEXT NOT NULL,
  batch_id       TEXT NOT NULL REFERENCES serial_batches (id),
  order_line_id  TEXT NOT NULL REFERENCES order_lines (id),
  qty            INTEGER NOT NULL CHECK (qty > 0),
  counted_at     TEXT NOT NULL,
  counted_by     TEXT NOT NULL,
  voided_at      TEXT,
  void_reason    TEXT,
  CHECK ((voided_at IS NULL AND void_reason IS NULL) OR (voided_at IS NOT NULL AND void_reason IS NOT NULL AND trim(void_reason) <> ''))
) STRICT;

CREATE INDEX ix_counted_units_batch_id ON counted_units (batch_id, counted_at);
CREATE INDEX ix_counted_units_line_live ON counted_units (order_line_id) WHERE voided_at IS NULL;

CREATE TRIGGER tr_count_insert_rules
BEFORE INSERT ON counted_units
BEGIN
  SELECT RAISE(ABORT, 'batch is locked')
  WHERE (SELECT locked_at FROM serial_batches WHERE id = NEW.batch_id) IS NOT NULL;

  SELECT RAISE(ABORT, 'batch and line belong to different orders')
  WHERE (SELECT order_id FROM serial_batches WHERE id = NEW.batch_id)
     <> (SELECT order_id FROM order_lines WHERE id = NEW.order_line_id);

  SELECT RAISE(ABORT, 'line is full')
  WHERE NEW.voided_at IS NULL
    AND (SELECT COUNT(*) FROM serial_numbers WHERE order_line_id = NEW.order_line_id AND voided_at IS NULL)
      + (SELECT COALESCE(SUM(qty), 0) FROM counted_units WHERE order_line_id = NEW.order_line_id AND voided_at IS NULL)
      + NEW.qty
     > (SELECT qty_ordered FROM order_lines WHERE id = NEW.order_line_id);
END;

-- As with serials, the only change allowed is voiding, once.
CREATE TRIGGER tr_count_update_rules
BEFORE UPDATE ON counted_units
BEGIN
  SELECT RAISE(ABORT, 'counted units cannot be edited, only voided')
  WHERE NEW.id IS NOT OLD.id
     OR NEW.batch_id IS NOT OLD.batch_id
     OR NEW.order_line_id IS NOT OLD.order_line_id
     OR NEW.qty IS NOT OLD.qty
     OR NEW.counted_at IS NOT OLD.counted_at
     OR NEW.counted_by IS NOT OLD.counted_by
     OR NEW.pc_id IS NOT OLD.pc_id
     OR OLD.voided_at IS NOT NULL;
END;

CREATE TRIGGER tr_count_delete_rules
BEFORE DELETE ON counted_units
BEGIN
  SELECT RAISE(ABORT, 'batch is locked: void the count instead')
  WHERE (SELECT locked_at FROM serial_batches WHERE id = OLD.batch_id) IS NOT NULL;
END;

-- Serials: a line is full when serials and counted units together reach the quantity ordered.
DROP TRIGGER tr_serial_insert_rules;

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
      + (SELECT COALESCE(SUM(qty), 0) FROM counted_units WHERE order_line_id = NEW.order_line_id AND voided_at IS NULL)
     >= (SELECT qty_ordered FROM order_lines WHERE id = NEW.order_line_id);
END;

DROP TRIGGER tr_batch_delete_rules;

CREATE TRIGGER tr_batch_delete_rules
BEFORE DELETE ON serial_batches
BEGIN
  SELECT RAISE(ABORT, 'batch has serials')
  WHERE EXISTS (SELECT 1 FROM serial_numbers WHERE batch_id = OLD.id);
  SELECT RAISE(ABORT, 'batch has counted units')
  WHERE EXISTS (SELECT 1 FROM counted_units WHERE batch_id = OLD.id);
  SELECT RAISE(ABORT, 'batch is locked')
  WHERE OLD.locked_at IS NOT NULL;
END;

DROP TRIGGER tr_line_qty_rules;

CREATE TRIGGER tr_line_qty_rules
BEFORE UPDATE OF qty_ordered, product_id, order_id ON order_lines
BEGIN
  SELECT RAISE(ABORT, 'quantity is below the units already captured')
  WHERE NEW.qty_ordered
      < (SELECT COUNT(*) FROM serial_numbers WHERE order_line_id = OLD.id AND voided_at IS NULL)
      + (SELECT COALESCE(SUM(qty), 0) FROM counted_units WHERE order_line_id = OLD.id AND voided_at IS NULL);

  SELECT RAISE(ABORT, 'line has serials: order cannot change')
  WHERE NEW.order_id IS NOT OLD.order_id
    AND (EXISTS (SELECT 1 FROM serial_numbers WHERE order_line_id = OLD.id)
         OR EXISTS (SELECT 1 FROM counted_units WHERE order_line_id = OLD.id));

  SELECT RAISE(ABORT, 'line has serials: product can only change to another serial-tracked product')
  WHERE NEW.product_id IS NOT OLD.product_id
    AND EXISTS (SELECT 1 FROM serial_numbers WHERE order_line_id = OLD.id)
    AND (SELECT requires_serial FROM products WHERE id = NEW.product_id) IS NOT 1;
END;

DROP VIEW v_order_progress;
DROP VIEW v_line_progress;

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
  (SELECT COUNT(*) FROM serial_numbers s WHERE s.order_line_id = l.id AND s.voided_at IS NULL) AS serialised,
  (SELECT COALESCE(SUM(c.qty), 0) FROM counted_units c WHERE c.order_line_id = l.id AND c.voided_at IS NULL) AS counted
FROM order_lines l
JOIN products p ON p.id = l.product_id;

CREATE VIEW v_order_progress AS
SELECT
  o.id AS order_id,
  COALESCE(SUM(lp.ordered), 0) AS units,
  COALESCE(SUM(lp.serialised + lp.counted), 0) AS done,
  COALESCE(SUM(lp.ordered - lp.serialised - lp.counted), 0) AS outstanding,
  COUNT(lp.line_id) AS line_count
FROM orders o
LEFT JOIN v_line_progress lp ON lp.order_id = o.id
GROUP BY o.id;
