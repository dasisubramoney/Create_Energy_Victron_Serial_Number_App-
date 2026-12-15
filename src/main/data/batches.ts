import type { BatchSummary } from '@shared/domain'
import { audit, DomainError, requireUser, tx, type DataContext } from './context'
import { getBatch, getOrderSummary, listBatches, orderLabel } from './queries'

const cleanStockRef = (value: string | null | undefined): string | null => {
  const v = (value ?? '').trim()
  if (v.length > 60) throw new DomainError('invalid', 'Keep the stock ref under 60 characters.')
  return v === '' ? null : v
}

function requireBatch(ctx: DataContext, batchId: string): BatchSummary {
  const batch = getBatch(ctx, batchId)
  if (!batch) throw new DomainError('not-found', 'That batch no longer exists.')
  return batch
}

/**
 * F9. Starts the next batch on an order, timestamped now. If a batch on this order is still
 * open, that batch is returned instead, so a second F9 never creates an empty batch.
 */
export function startBatch(
  ctx: DataContext,
  orderId: string,
  options: { stockRef?: string | null } = {}
): { batch: BatchSummary; resumed: boolean } {
  const user = requireUser(ctx)
  const order = getOrderSummary(ctx, orderId)
  if (!order) throw new DomainError('not-found', 'That order no longer exists.')
  const label = orderLabel(order)
  if (order.cancelledAt) {
    throw new DomainError(
      'cancelled',
      `${label.charAt(0).toUpperCase()}${label.slice(1)} is cancelled. Reopen it first.`
    )
  }

  const open = listBatches(ctx, orderId).find((b) => !b.finishedAt && !b.lockedAt)
  if (open) return { batch: open, resumed: true }

  if (order.outstanding === 0) {
    throw new DomainError('nothing-outstanding', `Nothing is outstanding on ${label}. Every unit is captured.`)
  }

  const stockRef = cleanStockRef(options.stockRef)
  const id = ctx.newId()
  tx(ctx, () => {
    const { next } = ctx.db
      .prepare('SELECT COALESCE(MAX(batch_number), 0) + 1 AS next FROM serial_batches WHERE order_id = ?')
      .get(orderId) as { next: number }
    ctx.db
      .prepare(
        `INSERT INTO serial_batches (id, pc_id, order_id, batch_number, serialised_at, captured_by, stock_ref)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, ctx.pcId, orderId, next, ctx.now(), user, stockRef)
    audit(ctx, 'batch', id, 'start', null, { orderId, batchNumber: next, stockRef })
  })
  return { batch: requireBatch(ctx, id), resumed: false }
}

export function setBatchStockRef(ctx: DataContext, batchId: string, stockRef: string | null): BatchSummary {
  const batch = requireBatch(ctx, batchId)
  if (batch.lockedAt) {
    throw new DomainError('locked', `Batch ${batch.batchNumber} is locked because a certificate was exported from it.`)
  }
  const value = cleanStockRef(stockRef)
  if (value === batch.stockRef) return batch
  tx(ctx, () => {
    ctx.db.prepare('UPDATE serial_batches SET stock_ref = ? WHERE id = ?').run(value, batchId)
    audit(ctx, 'batch', batchId, 'set-stock-ref', { stockRef: batch.stockRef }, { stockRef: value })
  })
  return requireBatch(ctx, batchId)
}

/** F10. A batch with no serials and no counted units is removed rather than kept as an empty batch. */
export function finishBatch(ctx: DataContext, batchId: string): { batch: BatchSummary | null; removedEmpty: boolean } {
  const batch = requireBatch(ctx, batchId)
  if (batch.finishedAt || batch.lockedAt) return { batch, removedEmpty: false }
  const anything = ctx.db
    .prepare(
      `SELECT 1 FROM serial_numbers WHERE batch_id = @batchId
       UNION ALL SELECT 1 FROM counted_units WHERE batch_id = @batchId LIMIT 1`
    )
    .get({ batchId })
  if (!anything) {
    tx(ctx, () => {
      ctx.db.prepare('DELETE FROM serial_batches WHERE id = ?').run(batchId)
      audit(ctx, 'batch', batchId, 'discard-empty', batch)
    })
    return { batch: null, removedEmpty: true }
  }
  tx(ctx, () => {
    ctx.db.prepare('UPDATE serial_batches SET finished_at = ? WHERE id = ?').run(ctx.now(), batchId)
    audit(ctx, 'batch', batchId, 'finish', null, { serials: batch.serialCount, counted: batch.countedCount })
  })
  return { batch: requireBatch(ctx, batchId), removedEmpty: false }
}

/** Called when a document is exported from a batch. After this, corrections are voids. */
export function lockBatch(ctx: DataContext, batchId: string): BatchSummary {
  const batch = requireBatch(ctx, batchId)
  if (batch.lockedAt) return batch
  if (!batch.finishedAt) {
    throw new DomainError(
      'not-finished',
      `Batch ${batch.batchNumber} is still open. Finish it with F10 before exporting.`
    )
  }
  tx(ctx, () => {
    ctx.db.prepare('UPDATE serial_batches SET locked_at = ? WHERE id = ?').run(ctx.now(), batchId)
    audit(ctx, 'batch', batchId, 'lock')
  })
  return requireBatch(ctx, batchId)
}
