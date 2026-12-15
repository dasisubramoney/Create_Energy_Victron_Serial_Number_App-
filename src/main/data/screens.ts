import type { OrderDetail } from '@shared/domain'
import { orderSaveSchema, type OrderSave } from '@shared/schemas/screens'
import type { CustomerOption, ProductOption, SerialiseView } from '@shared/screens'
import { audit, DomainError, tx, type DataContext } from './context'
import { findCustomer, findOrCreateCustomer, updateCustomer } from './customers'
import { addOrderLine, createOrder, removeOrderLine, updateOrderHeader, updateOrderLine } from './orders'
import { listProducts } from './products'
import { getOrderDetail, getOrderHeader, listBatchCounts, listBatchSerials } from './queries'

/** Everything the serialise screen shows for one order. */
export function serialiseView(ctx: DataContext, orderId: string): SerialiseView {
  const detail = getOrderDetail(ctx, orderId)
  if (!detail) throw new DomainError('not-found', 'That order no longer exists.')
  const openBatch = detail.batches.find((b) => !b.finishedAt && !b.lockedAt) ?? null
  const batchSerials = openBatch ? listBatchSerials(ctx, openBatch.id).filter((s) => !s.voidedAt) : []
  const batchCounts = openBatch ? listBatchCounts(ctx, openBatch.id).filter((c) => !c.voidedAt) : []
  const thisBatchByLine: Record<string, number> = {}
  for (const s of batchSerials) thisBatchByLine[s.lineId] = (thisBatchByLine[s.lineId] ?? 0) + 1
  for (const c of batchCounts) thisBatchByLine[c.lineId] = (thisBatchByLine[c.lineId] ?? 0) + c.qty
  const nextBatchNumber = detail.batches.reduce((n, b) => Math.max(n, b.batchNumber), 0) + 1
  return { detail, openBatch, thisBatchByLine, batchSerials, batchCounts, nextBatchNumber }
}

/**
 * The customer typed on an order form: an existing customer with the same VAT number or company is
 * reused, and its VAT number and contact are brought up to date from the form.
 */
function resolveCustomer(ctx: DataContext, input: OrderSave['customer']): string | null {
  if (!input || input.company.trim() === '') return null
  const found = findCustomer(ctx, input.company, input.vatNumber?.trim() || null)
  if (!found) return findOrCreateCustomer(ctx, input).id
  const vatNumber = input.vatNumber?.trim() || null
  const contactPerson = input.contactPerson?.trim() || null
  if (
    found.vatNumber !== vatNumber ||
    found.contactPerson !== contactPerson ||
    found.company !== input.company.trim()
  ) {
    updateCustomer(ctx, found.id, {
      company: input.company,
      vatNumber,
      contactPerson,
      notes: found.notes
    })
  }
  return found.id
}

/**
 * Saves the order edit form in one transaction: header, customer and lines. Lines missing from the form
 * are removed (refused if they have serials), new ones added, changed ones updated. A saved line's
 * reference cannot change; remove it and add a new line instead.
 */
export function saveOrder(ctx: DataContext, input: OrderSave): OrderDetail {
  const data = orderSaveSchema.parse(input)
  return tx(ctx, () => {
    const customerId = resolveCustomer(ctx, data.customer)
    const header = { ...data.header, customerId }

    if (data.orderId === null) {
      if (data.lines.length === 0) throw new DomainError('no-lines', 'Add at least one line before saving the order.')
      return createOrder(ctx, { header, lines: data.lines.map(({ lineId: _, ...l }) => l), source: 'manual' })
    }

    const before = getOrderDetail(ctx, data.orderId)
    if (!before) throw new DomainError('not-found', 'That order no longer exists.')
    const headerBefore = getOrderHeader(ctx, data.orderId)!
    // The private note comes from PrestaShop and stays as imported.
    updateOrderHeader(ctx, data.orderId, { ...header, psPrivateNote: headerBefore.psPrivateNote })

    const kept = new Set(data.lines.filter((l) => l.lineId).map((l) => l.lineId))
    for (const line of before.lines) {
      if (!kept.has(line.lineId)) removeOrderLine(ctx, line.lineId)
    }
    for (const line of data.lines) {
      if (!line.lineId) {
        const fresh: Partial<typeof line> = { ...line }
        delete fresh.lineId
        addOrderLine(ctx, data.orderId, fresh as Omit<typeof line, 'lineId'>)
        continue
      }
      const old = before.lines.find((l) => l.lineId === line.lineId)
      if (!old) throw new DomainError('not-found', 'A line on this form is no longer on the order. Reload the order.')
      if ((old.psReference ?? old.reference) !== line.reference) {
        throw new DomainError(
          'reference-change',
          `The reference of a saved line cannot change (${old.psReference ?? old.reference}). Remove the line and add a new one.`
        )
      }
      if (old.ordered !== line.qtyOrdered || old.description !== line.description) {
        updateOrderLine(ctx, line.lineId, {
          qtyOrdered: line.qtyOrdered,
          description: line.description,
          lineNote: line.lineNote ?? null
        })
      }
    }
    audit(ctx, 'order', data.orderId, 'save-form', null, { lines: data.lines.length })
    return getOrderDetail(ctx, data.orderId)!
  })
}

export function searchCustomers(ctx: DataContext, query: string): CustomerOption[] {
  const q = query.trim()
  if (!q) return []
  return ctx.db
    .prepare(
      `SELECT id, company, vat_number AS vatNumber, contact_person AS contactPerson FROM customers
       WHERE anonymised_at IS NULL AND (company LIKE '%' || ? || '%' OR vat_number LIKE ? || '%')
       ORDER BY company COLLATE NOCASE LIMIT 10`
    )
    .all(q, q) as CustomerOption[]
}

export function searchProducts(ctx: DataContext, query: string): ProductOption[] {
  const q = query.trim()
  if (!q) return []
  return listProducts(ctx, { query: q, limit: 15 }).map((p) => ({
    reference: p.reference,
    description: p.description,
    requiresSerial: p.requiresSerial,
    source: p.source
  }))
}
