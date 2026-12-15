import {
  docTypeOf,
  type CertificateData,
  type CompanySettings,
  type ExportFormat,
  type ExportRecord
} from '@shared/documents'
import type { BatchSummary, SerialRecord } from '@shared/domain'
import { formatDisplayTime } from '@shared/time'
import { lockBatch } from './batches'
import { audit, DomainError, requireUser, tx, type DataContext } from './context'
import { getCustomer } from './customers'
import { getOrderDetail, listOrderCounts, listOrderSerials, orderLabel } from './queries'

export interface ExportScope {
  orderId: string
  batchId: string | null
}

/**
 * Checks an export can go ahead and returns the batches it covers. A certificate shows
 * finished work only, so an open batch has to be finished first.
 */
export function batchesInScope(ctx: DataContext, scope: ExportScope): BatchSummary[] {
  const detail = getOrderDetail(ctx, scope.orderId)
  if (!detail) throw new DomainError('not-found', 'That order no longer exists.')
  if (detail.order.cancelledAt) {
    throw new DomainError('cancelled', 'This order is cancelled. Reopen it before exporting.')
  }
  if (scope.batchId) {
    const batch = detail.batches.find((b) => b.id === scope.batchId)
    if (!batch) throw new DomainError('not-found', 'That batch is not on this order.')
    if (!batch.finishedAt && !batch.lockedAt) {
      throw new DomainError('not-finished', `Batch ${batch.batchNumber} is still open. Finish it with F10 first.`)
    }
    if (batch.serialCount + batch.countedCount === 0) {
      throw new DomainError('empty', `Batch ${batch.batchNumber} has nothing left to export.`)
    }
    return [batch]
  }
  const open = detail.batches.find((b) => !b.finishedAt && !b.lockedAt)
  if (open) {
    throw new DomainError(
      'not-finished',
      `Batch ${open.batchNumber} is still open. Finish it with F10 before exporting the full order.`
    )
  }
  const withWork = detail.batches.filter((b) => b.serialCount + b.countedCount > 0)
  if (withWork.length === 0) throw new DomainError('empty', 'Nothing has been captured on this order yet.')
  return withWork
}

export function buildCertificate(
  ctx: DataContext,
  scope: ExportScope,
  company: CompanySettings,
  docNumber: string | null
): CertificateData {
  const batches = batchesInScope(ctx, scope)
  const detail = getOrderDetail(ctx, scope.orderId)!
  const header = detail.order
  const inScope = new Set(batches.map((b) => b.id))
  const live = listOrderSerials(ctx, scope.orderId).filter((s) => !s.voidedAt && inScope.has(s.batchId))
  const byLine = new Map<string, SerialRecord[]>()
  for (const s of live) byLine.set(s.lineId, [...(byLine.get(s.lineId) ?? []), s])
  const countedByLine = new Map<string, number>()
  let unitsCounted = 0
  for (const c of listOrderCounts(ctx, scope.orderId)) {
    if (c.voidedAt || !inScope.has(c.batchId)) continue
    countedByLine.set(c.lineId, (countedByLine.get(c.lineId) ?? 0) + c.qty)
    unitsCounted += c.qty
  }

  const customer = header.customerId ? getCustomer(ctx, header.customerId) : null
  const lines = detail.lines.map((l) => ({
    position: l.position,
    reference: l.psReference ?? l.reference,
    description: l.description,
    requiresSerial: l.requiresSerial,
    ordered: l.ordered,
    serialisedToDate: l.serialised,
    countedToDate: l.counted,
    counted: countedByLine.get(l.lineId) ?? 0,
    outstanding: l.outstanding,
    serials: (byLine.get(l.lineId) ?? []).map((s) => ({ serial: s.serial, batchNumber: s.batchNumber }))
  }))

  const { printContactName, exportFolder, ...letterhead } = company
  void exportFolder
  return {
    docNumber,
    issuedAt: ctx.now(),
    issuedBy: requireUser(ctx),
    scope: scope.batchId ? { kind: 'batch', batchNumber: batches[0]!.batchNumber } : { kind: 'order' },
    company: letterhead,
    order: {
      label: orderLabel(header),
      psOrderId: header.psOrderId,
      psReference: header.psReference,
      invoiceNo: header.invoiceNo,
      deliverySlipNo: header.deliverySlipNo,
      customerPo: header.customerPo,
      orderDate: header.orderDate
    },
    customer: customer
      ? {
          company: customer.company,
          vatNumber: customer.vatNumber,
          contactPerson: printContactName ? customer.contactPerson : null
        }
      : null,
    batches: batches.map((b) => ({
      batchNumber: b.batchNumber,
      serialisedAt: b.serialisedAt,
      capturedBy: b.capturedBy,
      stockRef: b.stockRef,
      serials: b.serialCount,
      counted: b.countedCount
    })),
    lines,
    outstanding: lines
      .filter((l) => l.outstanding > 0)
      .map((l) => ({ reference: l.reference, description: l.description, outstanding: l.outstanding })),
    serialsListed: live.length,
    unitsCounted
  }
}

interface ExportRow {
  id: string
  order_id: string
  batch_id: string | null
  batch_number: number | null
  doc_type: ExportRecord['docType']
  format: ExportFormat
  doc_number: string
  file_path: string
  exported_at: string
  exported_by: string
}

const toRecord = (r: ExportRow): ExportRecord => ({
  id: r.id,
  orderId: r.order_id,
  batchId: r.batch_id,
  batchNumber: r.batch_number,
  docType: r.doc_type,
  format: r.format,
  docNumber: r.doc_number,
  fileName: r.file_path.split(/[\\/]/).pop() ?? r.file_path,
  exportedAt: r.exported_at,
  exportedBy: r.exported_by
})

const EXPORT_SELECT = `SELECT d.*, b.batch_number FROM document_exports d
  LEFT JOIN serial_batches b ON b.id = d.batch_id`

export function listExports(ctx: DataContext, orderId: string): ExportRecord[] {
  const rows = ctx.db
    .prepare(`${EXPORT_SELECT} WHERE d.order_id = ? ORDER BY d.exported_at DESC, d.id DESC`)
    .all(orderId) as ExportRow[]
  return rows.map(toRecord)
}

/** The stored path of an export, for opening it. Never a path that came from the renderer. */
export function exportFilePath(ctx: DataContext, exportId: string): string {
  const row = ctx.db.prepare('SELECT file_path FROM document_exports WHERE id = ?').get(exportId) as
    { file_path: string } | undefined
  if (!row) throw new DomainError('not-found', 'That export is not in the history.')
  return row.file_path
}

/**
 * Records a written file. A certificate locks every batch it covers, so the serials it lists
 * cannot change afterwards except by a void with a reason.
 */
export function recordExport(
  ctx: DataContext,
  scope: ExportScope,
  format: ExportFormat,
  docNumber: string,
  filePath: string
): { record: ExportRecord; lockedBatches: number[] } {
  const user = requireUser(ctx)
  return tx(ctx, () => {
    const batches = batchesInScope(ctx, scope)
    const locked: number[] = []
    if (docTypeOf(format) === 'certificate') {
      for (const b of batches) {
        if (!b.lockedAt) {
          lockBatch(ctx, b.id)
          locked.push(b.batchNumber)
        }
      }
    }
    const id = ctx.newId()
    ctx.db
      .prepare(
        `INSERT INTO document_exports (id, pc_id, order_id, batch_id, doc_type, format, doc_number, file_path, exported_at, exported_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, ctx.pcId, scope.orderId, scope.batchId, docTypeOf(format), format, docNumber, filePath, ctx.now(), user)
    audit(ctx, 'export', id, 'create', null, { ...scope, format, docNumber, filePath, lockedBatches: locked })
    const row = ctx.db.prepare(`${EXPORT_SELECT} WHERE d.id = ?`).get(id) as ExportRow
    return { record: toRecord(row), lockedBatches: locked }
  })
}

/**
 * Every serial in scope, one row each, and every count of units without serial numbers, voided
 * ones included and marked, for the CSV and Excel serial lists. Times are South African time, as
 * printed everywhere else.
 */
export function buildSerialList(ctx: DataContext, scope: ExportScope) {
  const batches = batchesInScope(ctx, scope)
  const detail = getOrderDetail(ctx, scope.orderId)!
  const order = detail.order
  const customer = order.customerId ? getCustomer(ctx, order.customerId) : null
  const batchById = new Map(batches.map((b) => [b.id, b]))
  const lineById = new Map(detail.lines.map((l) => [l.lineId, l]))
  const headers = [
    'Order ID',
    'Order reference',
    'Invoice',
    'Customer',
    'Batch',
    'Batch serialised',
    'Stock ref',
    'Captured by',
    'Product reference',
    'Product',
    'Serial',
    'Units',
    'Scanned',
    'Entry',
    'Status',
    'Void reason'
  ]
  const common = (batchId: string, lineId: string) => {
    const b = batchById.get(batchId)!
    const l = lineById.get(lineId)
    return [
      order.psOrderId ?? '',
      order.psReference ?? '',
      order.invoiceNo ?? '',
      customer?.company ?? '',
      String(b.batchNumber),
      formatDisplayTime(b.serialisedAt),
      b.stockRef ?? '',
      b.capturedBy,
      l ? (l.psReference ?? l.reference) : '',
      l?.description ?? ''
    ]
  }
  const status = (voidedAt: string | null) => (voidedAt ? `Voided ${formatDisplayTime(voidedAt)}` : 'Live')
  const entries = [
    ...listOrderSerials(ctx, scope.orderId)
      .filter((s) => batchById.has(s.batchId))
      .map((s) => ({
        batch: s.batchNumber,
        at: s.scannedAt,
        row: [
          ...common(s.batchId, s.lineId),
          s.serial,
          '1',
          formatDisplayTime(s.scannedAt),
          s.entryMethod,
          status(s.voidedAt),
          s.voidReason ?? ''
        ]
      })),
    // Units counted without serial numbers: one row per count, with the quantity.
    ...listOrderCounts(ctx, scope.orderId)
      .filter((c) => batchById.has(c.batchId))
      .map((c) => ({
        batch: c.batchNumber,
        at: c.countedAt,
        row: [
          ...common(c.batchId, c.lineId),
          'No serial number',
          String(c.qty),
          formatDisplayTime(c.countedAt),
          'count',
          status(c.voidedAt),
          c.voidReason ?? ''
        ]
      }))
  ]
  entries.sort((x, y) => x.batch - y.batch || x.at.localeCompare(y.at))
  const rows = entries.map((e) => e.row)
  return {
    name: order.psOrderId ? `Order ${order.psOrderId}` : 'Serials',
    headers,
    rows,
    widths: [10, 16, 20, 30, 7, 19, 14, 16, 18, 48, 18, 7, 19, 8, 26, 30]
  }
}
