import type { CountRecord, CountResult } from '@shared/domain'
import { countInputSchema, voidCountInputSchema, type CountInput, type VoidCountInput } from '@shared/schemas/orders'
import { audit, DomainError, requireUser, tx, type DataContext } from './context'
import { getBatch, getCount, getLine, getOrderHeader } from './queries'

const units = (n: number): string => `${n} ${n === 1 ? 'unit' : 'units'}`

/**
 * "No serial number". Puts a quantity of one line into the open batch without serials. Works on
 * serial-tracked lines (a unit that came without a serial) and quantity-only lines alike.
 */
export function countUnits(ctx: DataContext, input: CountInput): CountResult {
  const data = countInputSchema.parse(input)
  const user = requireUser(ctx)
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
    if (order.cancelledAt) throw new DomainError('cancelled', 'This order is cancelled. Reopen it first.')

    const line = getLine(ctx, data.lineId)
    if (!line || line.orderId !== order.id) throw new DomainError('not-found', 'That line is not on this order.')
    if (line.outstanding <= 0) {
      throw new DomainError('line-full', `${line.description} is complete: all ${line.ordered} are captured.`)
    }
    if (data.qty > line.outstanding) {
      throw new DomainError(
        'too-many',
        `${line.description} has ${units(line.outstanding)} still to capture. Enter ${line.outstanding} or fewer.`
      )
    }

    const id = ctx.newId()
    ctx.db
      .prepare(
        `INSERT INTO counted_units (id, pc_id, batch_id, order_line_id, qty, counted_at, counted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, ctx.pcId, batch.id, line.lineId, data.qty, ctx.now(), user)
    audit(ctx, 'count', id, 'count', null, { batchId: batch.id, lineId: line.lineId, qty: data.qty })

    const { orderId, ...progress } = line
    void orderId
    return {
      count: getCount(ctx, id)!,
      line: { ...progress, counted: line.counted + data.qty, outstanding: line.outstanding - data.qty }
    }
  })
}

/** Takes counted units off an order while keeping the record, struck through, with the reason. */
export function voidCount(ctx: DataContext, input: VoidCountInput): CountRecord {
  const data = voidCountInputSchema.parse(input)
  const record = getCount(ctx, data.countId)
  if (!record) throw new DomainError('not-found', 'That count no longer exists.')
  if (record.voidedAt) throw new DomainError('already-void', 'That count is already voided.')
  tx(ctx, () => {
    ctx.db
      .prepare('UPDATE counted_units SET voided_at = ?, void_reason = ? WHERE id = ?')
      .run(ctx.now(), data.reason, data.countId)
    audit(ctx, 'count', data.countId, 'void', record, { reason: data.reason })
  })
  return getCount(ctx, data.countId)!
}
