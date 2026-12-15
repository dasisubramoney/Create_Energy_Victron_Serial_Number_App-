import type {
  OrderImportLine,
  OrderImportPreview,
  OrderImportSaved,
  OrderLineMatch,
  ParsedOrder
} from '@shared/imports'
import { orderImportSaveSchema, type OrderImportSave } from '@shared/schemas/imports'
import { defaultRequiresSerial } from '@shared/serials'
import { tx, type DataContext } from './context'
import { findCustomer, findOrCreateCustomer } from './customers'
import { addOrderLine, createOrder } from './orders'
import { getProductByAlias, getProductByReference } from './products'
import { findOrderByPsId, orderLabel } from './queries'

/**
 * PrestaShop order import. The preview shows every field and line read from the PDF, how each line
 * matches the product list, and whether the order is already in the app. Nothing is written until save.
 */

export interface OrderFile {
  name: string
  sha256: string
}

function matchLine(ctx: DataContext, reference: string): OrderLineMatch {
  const alias = getProductByAlias(ctx, reference)
  if (alias) {
    return {
      kind: 'alias',
      productReference: alias.reference,
      productDescription: alias.description,
      requiresSerial: alias.requiresSerial
    }
  }
  const direct = getProductByReference(ctx, reference)
  if (direct) {
    const fields = {
      productReference: direct.reference,
      productDescription: direct.description,
      requiresSerial: direct.requiresSerial
    }
    return direct.source === 'order-import' ? { kind: 'unlisted', ...fields } : { kind: 'listed', ...fields }
  }
  return { kind: 'new', requiresSerial: defaultRequiresSerial(reference) }
}

function existingQuantities(ctx: DataContext, orderId: string): Map<string, number> {
  const rows = ctx.db
    .prepare(
      `SELECT ps_reference AS ref, SUM(qty_ordered) AS qty FROM order_lines
       WHERE order_id = ? AND ps_reference IS NOT NULL GROUP BY ps_reference`
    )
    .all(orderId) as { ref: string; qty: number }[]
  return new Map(rows.map((r) => [r.ref, r.qty]))
}

export function previewOrderImport(
  ctx: DataContext,
  order: ParsedOrder,
  file: OrderFile,
  token: string
): OrderImportPreview {
  const existing = order.psOrderId ? findOrderByPsId(ctx, order.psOrderId) : null
  const onOrder = existing ? existingQuantities(ctx, existing.id) : new Map<string, number>()
  const lines: OrderImportLine[] = order.lines.map((line) => ({
    ...line,
    match: matchLine(ctx, line.reference),
    supplierDiffers: line.supplierReference !== null && line.supplierReference !== line.reference,
    existing: onOrder.has(line.reference) ? { quantity: onOrder.get(line.reference)! } : null
  }))
  const customer = order.company ? findCustomer(ctx, order.company, order.vatNumber) : null
  return {
    token,
    fileName: file.name,
    fileSha256: file.sha256,
    order,
    lines,
    customer: customer ? { id: customer.id, company: customer.company, vatNumber: customer.vatNumber } : null,
    existingOrder: existing ? { id: existing.id, label: orderLabel(existing) } : null
  }
}

/**
 * Saves the reviewed order. When the PrestaShop order is already in the app, only lines whose reference
 * is not on it yet are added; nothing is duplicated and existing lines are left as they are.
 */
export function saveOrderImport(ctx: DataContext, file: OrderFile, input: OrderImportSave): OrderImportSaved {
  const data = orderImportSaveSchema.parse(input)
  return tx(ctx, () => {
    const existing = data.header.psOrderId ? findOrderByPsId(ctx, data.header.psOrderId) : null
    if (existing) {
      const onOrder = existingQuantities(ctx, existing.id)
      const fresh = data.lines.filter((l) => !onOrder.has(l.reference.trim().toUpperCase()))
      for (const line of fresh) addOrderLine(ctx, existing.id, line)
      return { orderId: existing.id, label: orderLabel(existing), linesAdded: fresh.length, created: false }
    }
    const customer = data.customer ? findOrCreateCustomer(ctx, data.customer) : null
    const created = createOrder(ctx, {
      header: { ...data.header, customerId: customer?.id ?? null },
      lines: data.lines,
      source: 'pdf-import',
      sourceFileSha256: file.sha256
    })
    return {
      orderId: created.order.id,
      label: orderLabel(created.order),
      linesAdded: data.lines.length,
      created: true
    }
  })
}
