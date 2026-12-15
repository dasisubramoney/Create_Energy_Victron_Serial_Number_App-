import {
  deriveStatus,
  type BatchSummary,
  type CountRecord,
  type LineProgress,
  type OrderDetail,
  type OrderHeader,
  type OrderStatus,
  type OrderSummary,
  type SerialRecord
} from '@shared/domain'
import type { OrderListResult } from '@shared/screens'
import { getCustomer } from './customers'
import type { DataContext } from './context'

interface LineRow {
  line_id: string
  order_id: string
  position: number
  product_id: string
  reference: string
  ps_reference: string | null
  ps_supplier_reference: string | null
  description: string
  product_source: string
  ordered: number
  requires_serial: number
  serialised: number
  counted: number
}

const toLine = (r: LineRow): LineProgress => {
  const requiresSerial = r.requires_serial === 1
  return {
    lineId: r.line_id,
    position: r.position,
    productId: r.product_id,
    reference: r.reference,
    psReference: r.ps_reference,
    psSupplierReference: r.ps_supplier_reference,
    description: r.description,
    ordered: r.ordered,
    requiresSerial,
    serialised: r.serialised,
    counted: r.counted,
    outstanding: r.ordered - r.serialised - r.counted,
    unmatchedReference: r.product_source === 'order-import'
  }
}

export function lineProgress(ctx: DataContext, orderId: string): LineProgress[] {
  const rows = ctx.db
    .prepare('SELECT * FROM v_line_progress WHERE order_id = ? ORDER BY position')
    .all(orderId) as LineRow[]
  return rows.map(toLine)
}

export function getLine(ctx: DataContext, lineId: string): (LineProgress & { orderId: string }) | null {
  const row = ctx.db.prepare('SELECT * FROM v_line_progress WHERE line_id = ?').get(lineId) as LineRow | undefined
  return row ? { ...toLine(row), orderId: row.order_id } : null
}

interface HeaderRow {
  id: string
  ps_order_id: string | null
  ps_reference: string | null
  invoice_no: string | null
  delivery_slip_no: string | null
  customer_po: string | null
  customer_id: string | null
  customer_company: string | null
  order_date: string | null
  ps_private_note: string | null
  notes: string | null
  source: 'pdf-import' | 'manual'
  cancelled_at: string | null
  created_at: string
}

const toHeader = (r: HeaderRow): OrderHeader => ({
  id: r.id,
  psOrderId: r.ps_order_id,
  psReference: r.ps_reference,
  invoiceNo: r.invoice_no,
  deliverySlipNo: r.delivery_slip_no,
  customerPo: r.customer_po,
  customerId: r.customer_id,
  customerCompany: r.customer_company,
  orderDate: r.order_date,
  psPrivateNote: r.ps_private_note,
  notes: r.notes,
  source: r.source,
  cancelledAt: r.cancelled_at,
  createdAt: r.created_at
})

const HEADER_SELECT = `SELECT o.id, o.ps_order_id, o.ps_reference, o.invoice_no, o.delivery_slip_no, o.customer_po,
  o.customer_id, c.company AS customer_company, o.order_date, o.ps_private_note, o.notes, o.source,
  o.cancelled_at, o.created_at
  FROM orders o LEFT JOIN customers c ON c.id = o.customer_id`

export function getOrderHeader(ctx: DataContext, orderId: string): OrderHeader | null {
  const row = ctx.db.prepare(`${HEADER_SELECT} WHERE o.id = ?`).get(orderId) as HeaderRow | undefined
  return row ? toHeader(row) : null
}

export function findOrderByPsId(ctx: DataContext, psOrderId: string): OrderHeader | null {
  const row = ctx.db.prepare(`${HEADER_SELECT} WHERE o.ps_order_id = ?`).get(psOrderId) as HeaderRow | undefined
  return row ? toHeader(row) : null
}

/** How an order is named in messages: "order 7561", or its reference for manual orders. */
export function orderLabel(order: Pick<OrderHeader, 'psOrderId' | 'psReference'>): string {
  if (order.psOrderId) return `order ${order.psOrderId}`
  if (order.psReference) return `order ${order.psReference}`
  return 'a manual order'
}

function summarise(header: OrderHeader, lines: LineProgress[]): OrderSummary {
  const units = lines.reduce((n, l) => n + l.ordered, 0)
  const done = lines.reduce((n, l) => n + l.serialised + l.counted, 0)
  const outstanding = units - done
  return {
    ...header,
    units,
    done,
    outstanding,
    lineCount: lines.length,
    status: deriveStatus({ cancelledAt: header.cancelledAt, done, outstanding })
  }
}

export function getOrderSummary(ctx: DataContext, orderId: string): OrderSummary | null {
  const header = getOrderHeader(ctx, orderId)
  return header ? summarise(header, lineProgress(ctx, orderId)) : null
}

interface BatchRow {
  id: string
  order_id: string
  batch_number: number
  serialised_at: string
  captured_by: string
  stock_ref: string | null
  notes: string | null
  finished_at: string | null
  locked_at: string | null
  serial_count: number
  voided_count: number
  counted_count: number
}

const toBatch = (r: BatchRow): BatchSummary => ({
  id: r.id,
  orderId: r.order_id,
  batchNumber: r.batch_number,
  serialisedAt: r.serialised_at,
  capturedBy: r.captured_by,
  stockRef: r.stock_ref,
  notes: r.notes,
  finishedAt: r.finished_at,
  lockedAt: r.locked_at,
  serialCount: r.serial_count,
  voidedCount: r.voided_count,
  countedCount: r.counted_count
})

const BATCH_SELECT = `SELECT b.*,
  (SELECT COUNT(*) FROM serial_numbers s WHERE s.batch_id = b.id AND s.voided_at IS NULL) AS serial_count,
  (SELECT COUNT(*) FROM serial_numbers s WHERE s.batch_id = b.id AND s.voided_at IS NOT NULL) AS voided_count,
  (SELECT COALESCE(SUM(c.qty), 0) FROM counted_units c WHERE c.batch_id = b.id AND c.voided_at IS NULL) AS counted_count
  FROM serial_batches b`

export function listBatches(ctx: DataContext, orderId: string): BatchSummary[] {
  const rows = ctx.db.prepare(`${BATCH_SELECT} WHERE b.order_id = ? ORDER BY b.batch_number`).all(orderId) as BatchRow[]
  return rows.map(toBatch)
}

export function getBatch(ctx: DataContext, batchId: string): BatchSummary | null {
  const row = ctx.db.prepare(`${BATCH_SELECT} WHERE b.id = ?`).get(batchId) as BatchRow | undefined
  return row ? toBatch(row) : null
}

export function getOrderDetail(ctx: DataContext, orderId: string): OrderDetail | null {
  const header = getOrderHeader(ctx, orderId)
  if (!header) return null
  const lines = lineProgress(ctx, orderId)
  return {
    order: summarise(header, lines),
    customer: header.customerId ? getCustomer(ctx, header.customerId) : null,
    lines,
    batches: listBatches(ctx, orderId)
  }
}

interface SerialRow {
  id: string
  batch_id: string
  batch_number: number
  order_line_id: string
  serial: string
  scanned_at: string
  entry_method: SerialRecord['entryMethod']
  voided_at: string | null
  void_reason: string | null
}

const toSerial = (r: SerialRow): SerialRecord => ({
  id: r.id,
  batchId: r.batch_id,
  batchNumber: r.batch_number,
  lineId: r.order_line_id,
  serial: r.serial,
  scannedAt: r.scanned_at,
  entryMethod: r.entry_method,
  voidedAt: r.voided_at,
  voidReason: r.void_reason
})

const SERIAL_SELECT = `SELECT s.id, s.batch_id, b.batch_number, s.order_line_id, s.serial, s.scanned_at,
  s.entry_method, s.voided_at, s.void_reason
  FROM serial_numbers s JOIN serial_batches b ON b.id = s.batch_id`

/** Newest first, as the serialise screen lists them. Voided records included. */
export function listBatchSerials(ctx: DataContext, batchId: string): SerialRecord[] {
  const rows = ctx.db
    .prepare(`${SERIAL_SELECT} WHERE s.batch_id = ? ORDER BY s.scanned_at DESC, s.id DESC`)
    .all(batchId) as SerialRow[]
  return rows.map(toSerial)
}

/** In capture order, for history and certificates. Voided records included. */
export function listOrderSerials(ctx: DataContext, orderId: string): SerialRecord[] {
  const rows = ctx.db
    .prepare(`${SERIAL_SELECT} WHERE b.order_id = ? ORDER BY b.batch_number, s.scanned_at, s.id`)
    .all(orderId) as SerialRow[]
  return rows.map(toSerial)
}

export function getSerial(ctx: DataContext, serialId: string): SerialRecord | null {
  const row = ctx.db.prepare(`${SERIAL_SELECT} WHERE s.id = ?`).get(serialId) as SerialRow | undefined
  return row ? toSerial(row) : null
}

interface CountRow {
  id: string
  batch_id: string
  batch_number: number
  order_line_id: string
  qty: number
  counted_at: string
  counted_by: string
  voided_at: string | null
  void_reason: string | null
}

const toCount = (r: CountRow): CountRecord => ({
  id: r.id,
  batchId: r.batch_id,
  batchNumber: r.batch_number,
  lineId: r.order_line_id,
  qty: r.qty,
  countedAt: r.counted_at,
  countedBy: r.counted_by,
  voidedAt: r.voided_at,
  voidReason: r.void_reason
})

const COUNT_SELECT = `SELECT c.id, c.batch_id, b.batch_number, c.order_line_id, c.qty, c.counted_at, c.counted_by,
  c.voided_at, c.void_reason
  FROM counted_units c JOIN serial_batches b ON b.id = c.batch_id`

/** Newest first. Voided records included. */
export function listBatchCounts(ctx: DataContext, batchId: string): CountRecord[] {
  const rows = ctx.db
    .prepare(`${COUNT_SELECT} WHERE c.batch_id = ? ORDER BY c.counted_at DESC, c.id DESC`)
    .all(batchId) as CountRow[]
  return rows.map(toCount)
}

/** In capture order. Voided records included. */
export function listOrderCounts(ctx: DataContext, orderId: string): CountRecord[] {
  const rows = ctx.db
    .prepare(`${COUNT_SELECT} WHERE b.order_id = ? ORDER BY b.batch_number, c.counted_at, c.id`)
    .all(orderId) as CountRow[]
  return rows.map(toCount)
}

export function getCount(ctx: DataContext, countId: string): CountRecord | null {
  const row = ctx.db.prepare(`${COUNT_SELECT} WHERE c.id = ?`).get(countId) as CountRow | undefined
  return row ? toCount(row) : null
}

export interface OrderListOptions {
  query?: string
  status?: OrderStatus | null
  limit?: number
  offset?: number
}

export type { OrderListResult } from '@shared/screens'

/**
 * Orders list and search. Matches order ID exactly, reference and product references by
 * prefix, invoice, delivery slip, customer PO and customer company anywhere, and a serial
 * exactly (that order is returned and named in serialMatch).
 */
export function listOrders(ctx: DataContext, options: OrderListOptions = {}): OrderListResult {
  const q = (options.query ?? '').trim()
  const serialHit = q
    ? (ctx.db
        .prepare(
          `SELECT s.serial, b.order_id, s.voided_at FROM serial_numbers s JOIN serial_batches b ON b.id = s.batch_id
           WHERE s.serial = ? ORDER BY s.voided_at IS NOT NULL, s.scanned_at DESC LIMIT 1`
        )
        .get(q.replace(/\s+/g, '').toUpperCase()) as
        { serial: string; order_id: string; voided_at: string | null } | undefined)
    : undefined

  // References are stored upper case, so a prefix search is an index range: [q, q with last char + 1).
  const refQuery = q.toUpperCase()
  const refEnd = refQuery
    ? refQuery.slice(0, -1) + String.fromCharCode(refQuery.charCodeAt(refQuery.length - 1) + 1)
    : ''
  const status = options.status ?? null

  const matched = `
    SELECT o.id, COALESCE(o.order_date, o.created_at) AS sort_date, o.created_at FROM orders o
    LEFT JOIN customers c ON c.id = o.customer_id
    WHERE @q = ''
       OR o.id = @serialOrder
       OR o.ps_order_id = @q
       OR o.ps_reference LIKE @prefix
       OR o.invoice_no LIKE @anywhere
       OR o.delivery_slip_no LIKE @anywhere
       OR o.customer_po LIKE @anywhere
       OR c.company LIKE @anywhere
       OR o.id IN (SELECT order_id FROM order_lines WHERE ps_reference >= @refQuery AND ps_reference < @refEnd)
       OR o.id IN (SELECT order_id FROM order_lines WHERE product_id IN
                     (SELECT id FROM products WHERE reference >= @refQuery AND reference < @refEnd))`

  // Without a status filter only the page being shown needs its quantities worked out.
  const scope = status
    ? 'SELECT id, sort_date, created_at FROM m'
    : 'SELECT id, sort_date, created_at FROM m ORDER BY sort_date DESC, created_at DESC LIMIT @limit OFFSET @offset'

  const params = {
    q,
    prefix: `${q}%`,
    anywhere: `%${q}%`,
    refQuery,
    refEnd,
    serialOrder: serialHit?.order_id ?? null,
    status,
    limit: options.limit ?? 100,
    offset: options.offset ?? 0
  }

  const rows = ctx.db
    .prepare(
      `WITH m AS (${matched}),
       scope AS (${scope}),
       totals AS (
         SELECT l.order_id, SUM(l.qty_ordered) AS units, COUNT(*) AS lines
         FROM order_lines l
         WHERE l.order_id IN (SELECT id FROM scope) GROUP BY l.order_id
       ),
       done AS (
         SELECT order_id, SUM(n) AS n FROM (
           SELECT b.order_id, COUNT(*) AS n FROM serial_batches b
           JOIN serial_numbers s ON s.batch_id = b.id AND s.voided_at IS NULL
           WHERE b.order_id IN (SELECT id FROM scope) GROUP BY b.order_id
           UNION ALL
           SELECT b.order_id, SUM(c.qty) AS n FROM serial_batches b
           JOIN counted_units c ON c.batch_id = b.id AND c.voided_at IS NULL
           WHERE b.order_id IN (SELECT id FROM scope) GROUP BY b.order_id
         ) GROUP BY order_id
       ),
       summary AS (
         SELECT o.id, o.ps_order_id, o.ps_reference, o.invoice_no, o.delivery_slip_no, o.customer_po,
           o.customer_id, c.company AS customer_company, o.order_date, o.ps_private_note, o.notes, o.source,
           o.cancelled_at, o.created_at, scope.sort_date,
           COALESCE(totals.units, 0) AS units, COALESCE(done.n, 0) AS done,
           COALESCE(totals.lines, 0) AS line_count,
           CASE
             WHEN o.cancelled_at IS NOT NULL THEN 'Cancelled'
             WHEN COALESCE(totals.units, 0) - COALESCE(done.n, 0) = 0 THEN 'Fully serialised'
             WHEN COALESCE(done.n, 0) = 0 THEN 'Open'
             ELSE 'Part serialised'
           END AS status
         FROM scope JOIN orders o ON o.id = scope.id
         LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN totals ON totals.order_id = o.id
         LEFT JOIN done ON done.order_id = o.id
       )
       SELECT *, COUNT(*) OVER () AS total FROM summary
       WHERE @status IS NULL OR status = @status
       ORDER BY sort_date DESC, created_at DESC
       ${status ? 'LIMIT @limit OFFSET @offset' : ''}`
    )
    .all(params) as (HeaderRow & {
    units: number
    done: number
    line_count: number
    status: OrderStatus
    total: number
  })[]

  const total = status
    ? (rows[0]?.total ?? 0)
    : (ctx.db.prepare(`WITH m AS (${matched}) SELECT COUNT(*) AS n FROM m`).get(params) as { n: number }).n

  return {
    rows: rows.map((r) => ({
      ...toHeader(r),
      units: r.units,
      done: r.done,
      outstanding: r.units - r.done,
      lineCount: r.line_count,
      status: r.status
    })),
    total,
    serialMatch: serialHit
      ? { serial: serialHit.serial, orderId: serialHit.order_id, voided: serialHit.voided_at !== null }
      : null
  }
}
