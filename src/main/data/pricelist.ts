import type { PricelistApplied, PricelistParse, PricelistReport, PricelistSuggestion } from '@shared/imports'
import type { PricelistImportRecord, ProductsSummary } from '@shared/ipc'
import { pricelistDecisionsSchema, type PricelistDecisions } from '@shared/schemas/imports'
import { defaultRequiresSerial } from '@shared/serials'
import { audit, DomainError, requireUser, tx, type DataContext } from './context'

/**
 * Price list import: a dry run that compares the file with the products in the app, then an apply step
 * that writes the reviewed result. Prices are not read or stored. Existing serial-tracked choices are
 * never changed by an import, and no product is ever deleted.
 */

export interface PricelistFile {
  name: string
  sha256: string
}

interface ProductRow {
  id: string
  reference: string
  description: string
  section: string | null
  requires_serial: number
  active: number
  source: 'pricelist' | 'manual' | 'order-import'
}

interface LineCounts {
  lines: number
  serials: number
}

function loadProducts(ctx: DataContext): Map<string, ProductRow> {
  const rows = ctx.db
    .prepare('SELECT id, reference, description, section, requires_serial, active, source FROM products')
    .all() as ProductRow[]
  return new Map(rows.map((r) => [r.reference, r]))
}

function loadLineCounts(ctx: DataContext): Map<string, LineCounts> {
  const rows = ctx.db
    .prepare(
      `SELECT l.product_id AS productId, COUNT(DISTINCT l.id) AS lines, COUNT(s.id) AS serials
       FROM order_lines l LEFT JOIN serial_numbers s ON s.order_line_id = l.id
       GROUP BY l.product_id`
    )
    .all() as { productId: string; lines: number; serials: number }[]
  return new Map(rows.map((r) => [r.productId, { lines: r.lines, serials: r.serials }]))
}

function differences(a: string, b: string): number {
  if (a.length !== b.length) return Infinity
  let n = 0
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++
  return n
}

/** Likely list references for an order reference the list does not have. At most three. */
function suggestionsFor(
  ctx: DataContext,
  product: ProductRow,
  list: Map<string, { description: string }>
): PricelistSuggestion[] {
  const out: PricelistSuggestion[] = []
  const add = (reference: string, why: string) => {
    if (out.length < 3 && reference !== product.reference && !out.some((s) => s.reference === reference)) {
      out.push({ reference, description: list.get(reference)!.description, why })
    }
  }
  const supplierRefs = ctx.db
    .prepare(
      'SELECT DISTINCT ps_supplier_reference AS ref FROM order_lines WHERE product_id = ? AND ps_supplier_reference IS NOT NULL'
    )
    .all(product.id) as { ref: string }[]
  for (const { ref } of supplierRefs) {
    if (list.has(ref)) add(ref, 'Supplier reference on the PrestaShop order')
  }
  const close = [...list.keys()]
    .map((ref) => ({ ref, d: differences(ref, product.reference) }))
    .filter((c) => c.d <= 2)
    .sort((a, b) => a.d - b.d || a.ref.localeCompare(b.ref))
  for (const c of close) add(c.ref, c.d === 1 ? 'Differs by 1 character' : 'Differs by 2 characters')
  const family = product.reference.slice(0, 9)
  for (const ref of [...list.keys()].sort()) {
    if (ref.startsWith(family)) add(ref, 'Same product family')
  }
  return out
}

export function planPricelistImport(
  ctx: DataContext,
  parse: PricelistParse,
  file: PricelistFile,
  token: string
): PricelistReport {
  const products = loadProducts(ctx)
  const counts = loadLineCounts(ctx)
  const list = new Map(parse.products.map((p) => [p.reference, p]))

  const report: PricelistReport = {
    token,
    fileName: file.name,
    fileSha256: file.sha256,
    format: parse.format,
    edition: parse.edition,
    pages: parse.pages,
    rowsRead: parse.rowsRead,
    merged: parse.merged,
    skipped: parse.skipped,
    uniqueProducts: parse.products.length,
    startingAss: parse.products.filter((p) => p.reference.startsWith('ASS')).length,
    added: [],
    changed: [],
    reactivated: [],
    nowListed: [],
    missing: [],
    unmatched: [],
    unchanged: 0,
    previousEdition: null,
    alreadyApplied: null
  }

  for (const p of parse.products) {
    const existing = products.get(p.reference)
    if (!existing) {
      report.added.push({
        reference: p.reference,
        description: p.description,
        section: p.section,
        requiresSerial: defaultRequiresSerial(p.reference)
      })
    } else if (existing.source !== 'pricelist') {
      report.nowListed.push({ reference: p.reference, description: p.description, source: existing.source })
    } else if (existing.active === 0) {
      report.reactivated.push({ reference: p.reference, description: p.description })
    } else if (existing.description !== p.description || existing.section !== p.section) {
      report.changed.push({
        reference: p.reference,
        before: { description: existing.description, section: existing.section },
        after: { description: p.description, section: p.section }
      })
    } else {
      report.unchanged++
    }
  }

  for (const existing of products.values()) {
    if (existing.active === 0 || list.has(existing.reference)) continue
    const c = counts.get(existing.id) ?? { lines: 0, serials: 0 }
    if (existing.source === 'pricelist') {
      report.missing.push({
        reference: existing.reference,
        description: existing.description,
        section: existing.section,
        orderLines: c.lines
      })
    } else if (existing.source === 'order-import' && c.lines > 0) {
      report.unmatched.push({
        reference: existing.reference,
        description: existing.description,
        orderLines: c.lines,
        hasSerials: c.serials > 0,
        suggestions: suggestionsFor(ctx, existing, list)
      })
    }
  }
  report.missing.sort((a, b) => a.reference.localeCompare(b.reference))
  report.unmatched.sort((a, b) => a.reference.localeCompare(b.reference))

  const previous = ctx.db
    .prepare('SELECT edition FROM pricelist_imports ORDER BY applied_at DESC, id DESC LIMIT 1')
    .get() as { edition: string | null } | undefined
  report.previousEdition = previous?.edition ?? null
  const same = ctx.db
    .prepare(
      'SELECT applied_at AS appliedAt, applied_by AS appliedBy FROM pricelist_imports WHERE file_sha256 = ? ORDER BY applied_at DESC LIMIT 1'
    )
    .get(file.sha256) as { appliedAt: string; appliedBy: string } | undefined
  report.alreadyApplied = same ?? null
  return report
}

export function applyPricelistImport(
  ctx: DataContext,
  parse: PricelistParse,
  file: PricelistFile,
  input: PricelistDecisions
): PricelistApplied {
  const user = requireUser(ctx)
  const decisions = pricelistDecisionsSchema.parse(input)
  if (parse.products.length === 0) {
    throw new DomainError('empty-list', 'No products were found in this file, so nothing was changed.')
  }

  return tx(ctx, () => {
    const plan = planPricelistImport(ctx, parse, file, decisions.token)
    const list = new Map(parse.products.map((p) => [p.reference, p]))
    const unmatched = new Map(plan.unmatched.map((u) => [u.reference, u]))
    const missing = new Set(plan.missing.map((m) => m.reference))

    for (const [from, to] of Object.entries(decisions.mappings)) {
      if (to === null) continue
      if (!unmatched.has(from)) {
        throw new DomainError('bad-mapping', `${from} is not one of the order references to map. Run the check again.`)
      }
      if (!list.has(to)) {
        throw new DomainError('bad-mapping', `${to} is not in this price list. Pick a reference from the list.`)
      }
    }
    for (const ref of Object.keys(decisions.missing)) {
      if (!missing.has(ref)) {
        throw new DomainError('bad-decision', `${ref} is not missing from this list. Run the check again.`)
      }
    }

    const at = ctx.now()
    const products = loadProducts(ctx)
    const insert = ctx.db.prepare(
      `INSERT INTO products (id, pc_id, reference, description, section, pricelist_edition, requires_serial, active,
         source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'pricelist', ?, ?)`
    )
    const update = ctx.db.prepare(
      `UPDATE products SET description = ?, section = ?, pricelist_edition = ?, active = 1, source = 'pricelist',
         updated_at = ? WHERE id = ?`
    )
    for (const p of parse.products) {
      const existing = products.get(p.reference)
      if (existing) {
        update.run(p.description, p.section, parse.edition, at, existing.id)
      } else {
        const requiresSerial = defaultRequiresSerial(p.reference) ? 1 : 0
        insert.run(ctx.newId(), ctx.pcId, p.reference, p.description, p.section, parse.edition, requiresSerial, at, at)
      }
    }

    let deactivated = 0
    const deactivate = ctx.db.prepare('UPDATE products SET active = 0, updated_at = ? WHERE id = ?')
    for (const [ref, choice] of Object.entries(decisions.missing)) {
      if (choice !== 'inactive') continue
      deactivate.run(at, products.get(ref)!.id)
      deactivated++
    }

    let mapped = 0
    const after = loadProducts(ctx)
    for (const [from, to] of Object.entries(decisions.mappings)) {
      if (to === null) continue
      const source = after.get(from)!
      const target = after.get(to)!
      if (unmatched.get(from)!.hasSerials && target.requires_serial !== 1) {
        throw new DomainError(
          'has-serials',
          `${from} already has serials captured, and ${to} is quantity only. Map it to a serial-tracked product.`
        )
      }
      ctx.db
        .prepare(
          `INSERT INTO product_aliases (id, pc_id, alias, product_id, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (alias) DO UPDATE SET product_id = excluded.product_id`
        )
        .run(ctx.newId(), ctx.pcId, from, target.id, at, user)
      ctx.db
        .prepare('UPDATE order_lines SET product_id = ?, updated_at = ? WHERE product_id = ?')
        .run(target.id, at, source.id)
      deactivate.run(at, source.id)
      mapped++
    }

    const importId = ctx.newId()
    const changed = plan.changed.length + plan.nowListed.length + plan.reactivated.length
    ctx.db
      .prepare(
        `INSERT INTO pricelist_imports (id, pc_id, file_name, file_sha256, edition, pages, rows_read, merged_duplicates,
           skipped, added, changed, deactivated, decisions_json, applied_at, applied_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        importId,
        ctx.pcId,
        file.name,
        file.sha256,
        parse.edition,
        parse.pages,
        parse.rowsRead,
        parse.merged.reduce((n, m) => n + m.count - 1, 0),
        parse.skipped.length,
        plan.added.length,
        changed,
        deactivated,
        JSON.stringify({
          format: parse.format,
          missing: decisions.missing,
          mappings: decisions.mappings,
          added: plan.added.map((a) => a.reference),
          changed: plan.changed,
          nowListed: plan.nowListed.map((n) => n.reference),
          reactivated: plan.reactivated.map((r) => r.reference),
          merged: parse.merged,
          skipped: parse.skipped
        }),
        at,
        user
      )
    audit(ctx, 'pricelist_import', importId, 'apply', null, {
      fileName: file.name,
      edition: parse.edition,
      added: plan.added.length,
      changed,
      deactivated,
      mapped
    })
    return { importId, edition: parse.edition, added: plan.added.length, changed, deactivated, mapped }
  })
}

export function listPricelistImports(ctx: DataContext): PricelistImportRecord[] {
  return ctx.db
    .prepare(
      `SELECT id, file_name AS fileName, edition, rows_read AS rowsRead, added, changed, deactivated,
         applied_at AS appliedAt, applied_by AS appliedBy
       FROM pricelist_imports ORDER BY applied_at DESC, id DESC`
    )
    .all() as PricelistImportRecord[]
}

export function productsSummary(ctx: DataContext): ProductsSummary {
  const counts = ctx.db
    .prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(active), 0) AS active,
         COALESCE(SUM(CASE WHEN active = 1 AND requires_serial = 1 THEN 1 ELSE 0 END), 0) AS serialTracked,
         COALESCE(SUM(CASE WHEN active = 1 AND source = 'order-import' THEN 1 ELSE 0 END), 0) AS notInList
       FROM products`
    )
    .get() as Omit<ProductsSummary, 'edition'>
  const last = ctx.db
    .prepare('SELECT edition FROM pricelist_imports ORDER BY applied_at DESC, id DESC LIMIT 1')
    .get() as { edition: string | null } | undefined
  return { ...counts, edition: last?.edition ?? null }
}
