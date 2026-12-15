-- Importers (Phase 4).
-- The app does not track prices: the price list is read for references, descriptions and sections only.
ALTER TABLE products DROP COLUMN list_price_zar_cents;

-- A reference that means another product, e.g. a PrestaShop reference that differs from the price list
-- (PIN121251110 on the shop, PIN121251100 in the 2026-Q4 list). Order imports match through it.
CREATE TABLE product_aliases (
  id          TEXT PRIMARY KEY,
  pc_id       TEXT NOT NULL,
  alias       TEXT NOT NULL UNIQUE CHECK (alias = upper(trim(alias)) AND alias <> ''),
  product_id  TEXT NOT NULL REFERENCES products (id),
  created_at  TEXT NOT NULL,
  created_by  TEXT NOT NULL
) STRICT;

CREATE INDEX ix_product_aliases_product_id ON product_aliases (product_id);

-- Mapping a reference moves its order lines to the price list product. Lines that already have serials
-- may move only to another serial-tracked product, so captured serials stay valid.
DROP TRIGGER tr_line_qty_rules;

CREATE TRIGGER tr_line_qty_rules
BEFORE UPDATE OF qty_ordered, product_id, order_id ON order_lines
BEGIN
  SELECT RAISE(ABORT, 'quantity is below the serials already captured')
  WHERE NEW.qty_ordered < (SELECT COUNT(*) FROM serial_numbers WHERE order_line_id = OLD.id AND voided_at IS NULL);

  SELECT RAISE(ABORT, 'line has serials: order cannot change')
  WHERE NEW.order_id IS NOT OLD.order_id
    AND EXISTS (SELECT 1 FROM serial_numbers WHERE order_line_id = OLD.id);

  SELECT RAISE(ABORT, 'line has serials: product can only change to another serial-tracked product')
  WHERE NEW.product_id IS NOT OLD.product_id
    AND EXISTS (SELECT 1 FROM serial_numbers WHERE order_line_id = OLD.id)
    AND (SELECT requires_serial FROM products WHERE id = NEW.product_id) IS NOT 1;
END;
