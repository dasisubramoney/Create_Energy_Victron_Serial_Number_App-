import type { LineChoice, ScanOutcome, SerialRecord, UndoneEntry } from '@shared/domain'
import { scanInputSchema, voidSerialInputSchema, type ScanInput, type VoidSerialInput } from '@shared/schemas/orders'
import { isEan13, looksLikeVictronSerial, normaliseScan, NO_SCANNER_RULES, type ScannerRules } from '@shared/serials'
import { audit, DomainError, tx, type DataContext } from './context'
import { isKnownReference } from './products'
import { getBatch, getCount, getOrderHeader, getSerial, lineProgress, orderLabel } from './queries'

const PRODUCT_CODE_MESSAGE = "That's the product code, scan the serial barcode."

interface LiveSerialRow {
  serial: string
  batch_number: number
  order_id: string
  ps_order_id: string | null
  ps_reference: string | null
  description: string
}

function findLiveSerial(ctx: DataContext, serial: string): LiveSerialRow | undefined {
  return ctx.db
    .prepare(
      `SELECT s.serial, b.batch_number, o.id AS order_id, o.ps_order_id, o.ps_reference, l.description_as_ordered AS description
       FROM serial_numbers s
       JOIN serial_batches b ON b.id = s.batch_id
       JOIN orders o ON o.id = b.order_id
       JOIN order_lines l ON l.id = s.order_line_id
       WHERE s.serial = ? AND s.voided_at IS NULL`
    )
    .get(serial) as LiveSerialRow | undefined
}

/**
 * One scan. The serial is committed before this returns, so nothing is lost if the app or
 * the PC stops straight after. Outcomes other than `accepted` save nothing.
 */
export function recordScan(ctx: DataContext, input: ScanInput, rules: ScannerRules = NO_SCANNER_RULES): ScanOutcome {
  const data = scanInputSchema.parse(input)
  const serial = normaliseScan(data.code, rules)
  if (!serial) return { kind: 'empty' }

  return tx(ctx, () => {
    const batch = getBatch(ctx, data.batchId)
    if (!batch) throw new DomainError('not-found', 'That batch no longer exists. Start a new batch with F9.')
    if (batch.lockedAt) {
      throw new DomainError(
        'locked',
        `Batch ${batch.batchNumber} is locked because a certificate was exported from it. Start a new batch with F9.`
      )
    }
    if (batch.finishedAt) {
      throw new DomainError('finished', `Batch ${batch.batchNumber} is finished. Start a new batch with F9.`)
    }
    const order = getOrderHeader(ctx, batch.orderId)!
    if (order.cancelledAt) throw new DomainError('cancelled', `This order is cancelled. Reopen it first.`)

    if (isEan13(serial) || isKnownReference(ctx, serial)) {
      return { kind: 'product-code', serial, message: PRODUCT_CODE_MESSAGE }
    }

    const existing = findLiveSerial(ctx, serial)
    if (existing) {
      const message =
        existing.order_id === order.id
          ? `Serial ${serial} is already on this order (batch ${existing.batch_number}, line: ${existing.description}). Scan a different unit.`
          : `Serial ${serial} is already on ${orderLabel({ psOrderId: existing.ps_order_id, psReference: existing.ps_reference })} (line: ${existing.description}). Remove it there first or scan a different unit.`
      return { kind: 'duplicate', serial, message }
    }

    const lines = lineProgress(ctx, order.id)
    let line
    if (data.lineId) {
      line = lines.find((l) => l.lineId === data.lineId)
      if (!line) throw new DomainError('not-found', 'That line is not on this order. Release the line with Alt+0.')
      if (!line.requiresSerial) {
        throw new DomainError('qty-only', `${line.description} is quantity only. No serials are captured for it.`)
      }
      if (line.outstanding <= 0) {
        return {
          kind: 'line-full',
          serial,
          message: `${line.description} is complete: all ${line.ordered} are captured. Click another line, or press Alt+0 to release this one.`
        }
      }
    } else {
      const candidates = lines.filter((l) => l.requiresSerial && l.outstanding > 0)
      if (candidates.length === 0) {
        return {
          kind: 'order-full',
          serial,
          message: lines.some((l) => l.outstanding > 0)
            ? `Every serial-tracked line on ${orderLabel(order)} is complete. Count the lines without serial numbers, or finish the batch with F10.`
            : `Every line on ${orderLabel(order)} is complete. Finish the batch with F10.`
        }
      }
      if (candidates.length > 1) {
        const choices: LineChoice[] = candidates.map((l) => ({
          lineId: l.lineId,
          position: l.position,
          reference: l.reference,
          description: l.description,
          outstanding: l.outstanding
        }))
        return { kind: 'choose-line', serial, choices }
      }
      line = candidates[0]!
    }

    const id = ctx.newId()
    ctx.db
      .prepare(
        `INSERT INTO serial_numbers (id, pc_id, batch_id, order_line_id, serial, scanned_at, entry_method)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, ctx.pcId, batch.id, line.lineId, serial, ctx.now(), data.method)

    return {
      kind: 'accepted',
      serialId: id,
      serial,
      line: { ...line, serialised: line.serialised + 1, outstanding: line.outstanding - 1 },
      formatWarning: !looksLikeVictronSerial(serial)
    }
  })
}

/**
 * Ctrl+Z. Removes the newest serial or count in a batch that has not been locked by an export.
 */
export function undoLastScan(ctx: DataContext, batchId: string): UndoneEntry | null {
  const batch = getBatch(ctx, batchId)
  if (!batch) throw new DomainError('not-found', 'That batch no longer exists.')
  if (batch.lockedAt) {
    throw new DomainError(
      'locked',
      `Batch ${batch.batchNumber} is locked because a certificate was exported from it. Void the entry instead, with a reason.`
    )
  }
  return tx(ctx, () => {
    const last = ctx.db
      .prepare(
        `SELECT kind, id FROM (
           SELECT 'serial' AS kind, id, scanned_at AS at FROM serial_numbers WHERE batch_id = @batchId AND voided_at IS NULL
           UNION ALL
           SELECT 'count' AS kind, id, counted_at AS at FROM counted_units WHERE batch_id = @batchId AND voided_at IS NULL
         ) ORDER BY at DESC, id DESC LIMIT 1`
      )
      .get({ batchId }) as { kind: 'serial' | 'count'; id: string } | undefined
    if (!last) return null
    if (last.kind === 'serial') {
      const record = getSerial(ctx, last.id)!
      ctx.db.prepare('DELETE FROM serial_numbers WHERE id = ?').run(last.id)
      audit(ctx, 'serial', last.id, 'undo', record)
      return { kind: 'serial', record }
    }
    const record = getCount(ctx, last.id)!
    ctx.db.prepare('DELETE FROM counted_units WHERE id = ?').run(last.id)
    audit(ctx, 'count', last.id, 'undo', record)
    return { kind: 'count', record }
  })
}

/** Takes a serial off an order while keeping the record, struck through, with the reason. */
export function voidSerial(ctx: DataContext, input: VoidSerialInput): SerialRecord {
  const data = voidSerialInputSchema.parse(input)
  const record = getSerial(ctx, data.serialId)
  if (!record) throw new DomainError('not-found', 'That serial record no longer exists.')
  if (record.voidedAt) throw new DomainError('already-void', `Serial ${record.serial} is already voided.`)
  tx(ctx, () => {
    ctx.db
      .prepare('UPDATE serial_numbers SET voided_at = ?, void_reason = ? WHERE id = ?')
      .run(ctx.now(), data.reason, data.serialId)
    audit(ctx, 'serial', data.serialId, 'void', record, { reason: data.reason })
  })
  return getSerial(ctx, data.serialId)!
}
