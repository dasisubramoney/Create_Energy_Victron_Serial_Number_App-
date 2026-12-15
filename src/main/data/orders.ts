import type { OrderDetail } from '@shared/domain'
import {
  newOrderInputSchema,
  orderHeaderInputSchema,
  orderLineInputSchema,
  type NewOrderInput,
  type OrderHeaderInput,
  type OrderLineInput
} from '@shared/schemas/orders'
import { audit, DomainError, tx, type DataContext } from './context'
import { getCustomer } from './customers'
import { ensureProductForLine } from './products'
import { findOrderByPsId, getLine, getOrderDetail, getOrderHeader, orderLabel } from './queries'

type ParsedLine = ReturnType<typeof orderLineInputSchema.parse>
type ParsedHeader = ReturnType<typeof orderHeaderInputSchema.parse>

function checkHeader(ctx: DataContext, header: ParsedHeader, ownId: string | null): void {
  if (header.psOrderId) {
    const other = findOrderByPsId(ctx, header.psOrderId)
    if (other && other.id !== ownId) {
      throw new DomainError(
        'duplicate-order',
        `Order ${header.psOrderId} is already in the app. Open it from the Orders list instead of adding it again.`
      )
    }
  }
  if (header.customerId && !getCustomer(ctx, header.customerId)) {
    throw new DomainError('not-found', 'The chosen customer no longer exists. Pick the customer again.')
  }
}

function insertLine(ctx: DataContext, orderId: string, line: ParsedLine, position: number): string {
  const { product } = ensureProductForLine(ctx, line.reference, line.description)
  const id = ctx.newId()
  const at = ctx.now()
  ctx.db
    .prepare(
      `INSERT INTO order_lines (id, pc_id, order_id, product_id, ps_reference, ps_supplier_reference,
         description_as_ordered, qty_ordered, position, line_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      ctx.pcId,
      orderId,
      product.id,
      line.reference,
      line.psSupplierReference,
      line.description,
      line.qtyOrdered,
      position,
      line.lineNote,
      at,
      at
    )
  return id
}

function requireOpenOrder(ctx: DataContext, orderId: string) {
  const order = getOrderHeader(ctx, orderId)
  if (!order) throw new DomainError('not-found', 'That order no longer exists.')
  if (order.cancelledAt) {
    throw new DomainError('cancelled', `${capitalise(orderLabel(order))} is cancelled. Reopen it before changing it.`)
  }
  return order
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function createOrder(ctx: DataContext, input: NewOrderInput): OrderDetail {
  const data = newOrderInputSchema.parse(input)
  checkHeader(ctx, data.header, null)
  const id = ctx.newId()
  const at = ctx.now()
  tx(ctx, () => {
    const h = data.header
    ctx.db
      .prepare(
        `INSERT INTO orders (id, pc_id, ps_order_id, ps_reference, invoice_no, delivery_slip_no, customer_po,
           customer_id, order_date, ps_private_note, notes, source, source_file_sha256, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        ctx.pcId,
        h.psOrderId,
        h.psReference,
        h.invoiceNo,
        h.deliverySlipNo,
        h.customerPo,
        h.customerId,
        h.orderDate,
        h.psPrivateNote,
        h.notes,
        data.source,
        data.sourceFileSha256,
        at,
        at
      )
    data.lines.forEach((line, i) => insertLine(ctx, id, line, i + 1))
    audit(ctx, 'order', id, 'create', null, { header: h, lines: data.lines, source: data.source })
  })
  return getOrderDetail(ctx, id)!
}

export function updateOrderHeader(ctx: DataContext, orderId: string, input: OrderHeaderInput): OrderDetail {
  const before = requireOpenOrder(ctx, orderId)
  const h = orderHeaderInputSchema.parse(input)
  checkHeader(ctx, h, orderId)
  tx(ctx, () => {
    ctx.db
      .prepare(
        `UPDATE orders SET ps_order_id = ?, ps_reference = ?, invoice_no = ?, delivery_slip_no = ?, customer_po = ?,
           customer_id = ?, order_date = ?, notes = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        h.psOrderId,
        h.psReference,
        h.invoiceNo,
        h.deliverySlipNo,
        h.customerPo,
        h.customerId,
        h.orderDate,
        h.notes,
        ctx.now(),
        orderId
      )
    audit(ctx, 'order', orderId, 'update', before, h)
  })
  return getOrderDetail(ctx, orderId)!
}

export function addOrderLine(ctx: DataContext, orderId: string, input: OrderLineInput): OrderDetail {
  requireOpenOrder(ctx, orderId)
  const line = orderLineInputSchema.parse(input)
  tx(ctx, () => {
    const { next } = ctx.db
      .prepare('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM order_lines WHERE order_id = ?')
      .get(orderId) as { next: number }
    const lineId = insertLine(ctx, orderId, line, next)
    audit(ctx, 'order_line', lineId, 'create', null, { orderId, ...line })
  })
  return getOrderDetail(ctx, orderId)!
}

/** Quantity, description and note can change. A line's product cannot once it has serials. */
export function updateOrderLine(
  ctx: DataContext,
  lineId: string,
  input: { qtyOrdered: number; description: string; lineNote?: string | null }
): OrderDetail {
  const line = getLine(ctx, lineId)
  if (!line) throw new DomainError('not-found', 'That order line no longer exists.')
  requireOpenOrder(ctx, line.orderId)
  const data = orderLineInputSchema
    .pick({ qtyOrdered: true, description: true, lineNote: true })
    .parse({ qtyOrdered: input.qtyOrdered, description: input.description, lineNote: input.lineNote })
  const captured = line.serialised + line.counted
  if (data.qtyOrdered < captured) {
    const what =
      line.counted === 0
        ? `${line.serialised} serials`
        : line.serialised === 0
          ? `${line.counted} units counted`
          : `${line.serialised} serials and ${line.counted} units counted`
    throw new DomainError(
      'below-serialised',
      `${line.description} already has ${what}. Void ${captured - data.qtyOrdered} of them before lowering the quantity to ${data.qtyOrdered}.`
    )
  }
  tx(ctx, () => {
    ctx.db
      .prepare(
        'UPDATE order_lines SET qty_ordered = ?, description_as_ordered = ?, line_note = ?, updated_at = ? WHERE id = ?'
      )
      .run(data.qtyOrdered, data.description, data.lineNote, ctx.now(), lineId)
    audit(
      ctx,
      'order_line',
      lineId,
      'update',
      { qtyOrdered: line.ordered, description: line.description },
      { qtyOrdered: data.qtyOrdered, description: data.description, lineNote: data.lineNote }
    )
  })
  return getOrderDetail(ctx, line.orderId)!
}

export function removeOrderLine(ctx: DataContext, lineId: string): OrderDetail {
  const line = getLine(ctx, lineId)
  if (!line) throw new DomainError('not-found', 'That order line no longer exists.')
  requireOpenOrder(ctx, line.orderId)
  const anySerials = ctx.db
    .prepare(
      `SELECT 1 FROM serial_numbers WHERE order_line_id = @lineId
       UNION ALL SELECT 1 FROM counted_units WHERE order_line_id = @lineId LIMIT 1`
    )
    .get({ lineId })
  if (anySerials) {
    throw new DomainError(
      'has-serials',
      `${line.description} has units captured against it, so the line stays. Set its quantity instead.`
    )
  }
  tx(ctx, () => {
    ctx.db.prepare('DELETE FROM order_lines WHERE id = ?').run(lineId)
    audit(ctx, 'order_line', lineId, 'delete', line)
  })
  return getOrderDetail(ctx, line.orderId)!
}

export function cancelOrder(ctx: DataContext, orderId: string, reason: string | null = null): OrderDetail {
  const order = getOrderHeader(ctx, orderId)
  if (!order) throw new DomainError('not-found', 'That order no longer exists.')
  if (order.cancelledAt) return getOrderDetail(ctx, orderId)!
  tx(ctx, () => {
    const at = ctx.now()
    ctx.db.prepare('UPDATE orders SET cancelled_at = ?, updated_at = ? WHERE id = ?').run(at, at, orderId)
    ctx.db
      .prepare(
        'UPDATE serial_batches SET finished_at = ? WHERE order_id = ? AND finished_at IS NULL AND locked_at IS NULL'
      )
      .run(at, orderId)
    audit(ctx, 'order', orderId, 'cancel', null, { reason })
  })
  return getOrderDetail(ctx, orderId)!
}

export function reopenOrder(ctx: DataContext, orderId: string): OrderDetail {
  const order = getOrderHeader(ctx, orderId)
  if (!order) throw new DomainError('not-found', 'That order no longer exists.')
  if (!order.cancelledAt) return getOrderDetail(ctx, orderId)!
  tx(ctx, () => {
    ctx.db.prepare('UPDATE orders SET cancelled_at = NULL, updated_at = ? WHERE id = ?').run(ctx.now(), orderId)
    audit(ctx, 'order', orderId, 'reopen', { cancelledAt: order.cancelledAt })
  })
  return getOrderDetail(ctx, orderId)!
}

/** Only an order that never had a batch can be deleted. Anything else is cancelled. */
export function deleteOrder(ctx: DataContext, orderId: string): void {
  const order = getOrderHeader(ctx, orderId)
  if (!order) return
  const batches = ctx.db.prepare('SELECT COUNT(*) AS n FROM serial_batches WHERE order_id = ?').get(orderId) as {
    n: number
  }
  if (batches.n > 0) {
    throw new DomainError(
      'has-batches',
      `${capitalise(orderLabel(order))} has serial batches, so it cannot be deleted. Cancel it instead.`
    )
  }
  tx(ctx, () => {
    ctx.db.prepare('DELETE FROM orders WHERE id = ?').run(orderId)
    audit(ctx, 'order', orderId, 'delete', order)
  })
}
