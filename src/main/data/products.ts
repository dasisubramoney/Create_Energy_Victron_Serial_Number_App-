import type { ProductRecord } from '@shared/domain'
import { productInputSchema, type ProductInput } from '@shared/schemas/orders'
import { defaultRequiresSerial } from '@shared/serials'
import { audit, DomainError, tx, type DataContext } from './context'

interface ProductRow {
  id: string
  reference: string
  description: string
  section: string | null
  pricelist_edition: string | null
  requires_serial: number
  active: number
  source: ProductRecord['source']
}

const toRecord = (r: ProductRow): ProductRecord => ({
  id: r.id,
  reference: r.reference,
  description: r.description,
  section: r.section,
  pricelistEdition: r.pricelist_edition,
  requiresSerial: r.requires_serial === 1,
  active: r.active === 1,
  source: r.source
})

export function getProduct(ctx: DataContext, id: string): ProductRecord | null {
  const row = ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(id) as ProductRow | undefined
  return row ? toRecord(row) : null
}

export function getProductByReference(ctx: DataContext, reference: string): ProductRecord | null {
  const row = ctx.db.prepare('SELECT * FROM products WHERE reference = ?').get(reference.trim().toUpperCase()) as
    ProductRow | undefined
  return row ? toRecord(row) : null
}

/** The product a reference was mapped to in a price list import, e.g. PIN121251110 to PIN121251100. */
export function getProductByAlias(ctx: DataContext, reference: string): ProductRecord | null {
  const row = ctx.db
    .prepare('SELECT p.* FROM product_aliases a JOIN products p ON p.id = a.product_id WHERE a.alias = ?')
    .get(reference.trim().toUpperCase()) as ProductRow | undefined
  return row ? toRecord(row) : null
}

export function createProduct(
  ctx: DataContext,
  input: ProductInput,
  source: ProductRecord['source'] = 'manual'
): ProductRecord {
  const data = productInputSchema.parse(input)
  const existing = getProductByReference(ctx, data.reference)
  if (existing) {
    throw new DomainError(
      'duplicate-reference',
      `Reference ${data.reference} is already a product: ${existing.description}.`
    )
  }
  const id = ctx.newId()
  const at = ctx.now()
  const requiresSerial = data.requiresSerial ?? defaultRequiresSerial(data.reference)
  tx(ctx, () => {
    ctx.db
      .prepare(
        `INSERT INTO products (id, pc_id, reference, description, section, requires_serial, active, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .run(id, ctx.pcId, data.reference, data.description, data.section, requiresSerial ? 1 : 0, source, at, at)
    audit(ctx, 'product', id, 'create', null, { ...data, requiresSerial, source })
  })
  return getProduct(ctx, id)!
}

/**
 * Finds the product for an order line by its PrestaShop reference, directly or through a mapping.
 * A reference not in the product list becomes an `order-import` product, flagged in the UI as not in the price list.
 */
export function ensureProductForLine(
  ctx: DataContext,
  reference: string,
  description: string
): { product: ProductRecord; created: boolean } {
  // A mapping wins: the mapped-from product is kept, inactive, only for history.
  const existing = getProductByAlias(ctx, reference) ?? getProductByReference(ctx, reference)
  if (existing) return { product: existing, created: false }
  return { product: createProduct(ctx, { reference, description }, 'order-import'), created: true }
}

export function setRequiresSerial(ctx: DataContext, id: string, requiresSerial: boolean): ProductRecord {
  const before = getProduct(ctx, id)
  if (!before) throw new DomainError('not-found', 'That product no longer exists.')
  if (before.requiresSerial === requiresSerial) return before
  if (!requiresSerial) {
    const captured = ctx.db
      .prepare(
        `SELECT COUNT(*) AS n FROM serial_numbers s JOIN order_lines l ON l.id = s.order_line_id
         WHERE l.product_id = ? AND s.voided_at IS NULL`
      )
      .get(id) as { n: number }
    if (captured.n > 0) {
      throw new DomainError(
        'has-serials',
        `${before.reference} already has ${captured.n} serials captured. Void them before making it quantity only.`
      )
    }
  }
  tx(ctx, () => {
    ctx.db
      .prepare('UPDATE products SET requires_serial = ?, updated_at = ? WHERE id = ?')
      .run(requiresSerial ? 1 : 0, ctx.now(), id)
    audit(ctx, 'product', id, 'set-requires-serial', { requiresSerial: before.requiresSerial }, { requiresSerial })
  })
  return getProduct(ctx, id)!
}

export function listProducts(
  ctx: DataContext,
  options: { query?: string; includeInactive?: boolean; limit?: number } = {}
): ProductRecord[] {
  const q = (options.query ?? '').trim()
  const rows = ctx.db
    .prepare(
      `SELECT * FROM products
       WHERE (? = 1 OR active = 1)
         AND (? = '' OR reference LIKE ? || '%' OR description LIKE '%' || ? || '%')
       ORDER BY reference LIMIT ?`
    )
    .all(options.includeInactive ? 1 : 0, q, q.toUpperCase(), q, options.limit ?? 200) as ProductRow[]
  return rows.map(toRecord)
}

/**
 * True when a scanned code is a product reference rather than a serial: a product in the list,
 * or a PrestaShop reference or supplier reference on any order line.
 */
export function isKnownReference(ctx: DataContext, code: string): boolean {
  const hit = ctx.db
    .prepare(
      `SELECT 1 FROM products WHERE reference = @code
       UNION ALL SELECT 1 FROM order_lines WHERE ps_reference = @code
       UNION ALL SELECT 1 FROM order_lines WHERE ps_supplier_reference = @code
       UNION ALL SELECT 1 FROM product_aliases WHERE alias = @code
       LIMIT 1`
    )
    .get({ code })
  return hit !== undefined
}
