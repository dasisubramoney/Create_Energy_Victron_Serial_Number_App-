import { describe, expect, it } from 'vitest'
import { finishBatch, lockBatch, setBatchStockRef, startBatch } from '../../../src/main/data/batches'
import { auditTrail, DomainError } from '../../../src/main/data/context'
import { anonymiseCustomer, createCustomer, exportCustomerPersonalData } from '../../../src/main/data/customers'
import { nextDocumentNumber } from '../../../src/main/data/documents'
import {
  addOrderLine,
  cancelOrder,
  createOrder,
  deleteOrder,
  removeOrderLine,
  reopenOrder,
  updateOrderHeader,
  updateOrderLine
} from '../../../src/main/data/orders'
import { createProduct, getProductByReference, setRequiresSerial } from '../../../src/main/data/products'
import {
  getOrderDetail,
  getOrderSummary,
  listBatchCounts,
  listBatchSerials,
  listOrderSerials
} from '../../../src/main/data/queries'
import { recordScan, undoLastScan, voidSerial } from '../../../src/main/data/scans'
import { countUnits, voidCount } from '../../../src/main/data/counts'
import { deriveStatus, type ScanOutcome } from '../../../src/shared/domain'
import { normaliseScan } from '../../../src/shared/serials'
import { line, orderWithBatch, sampleOrder, testContext, tickingClock } from './helpers'

function accepted(outcome: ScanOutcome) {
  if (outcome.kind !== 'accepted') throw new Error(`Expected accepted, got ${JSON.stringify(outcome)}`)
  return outcome
}

const scan = (ctx: ReturnType<typeof testContext>, batchId: string, code: string, lineId: string | null = null) =>
  recordScan(ctx, { batchId, code, lineId, method: 'scan' })

describe('partial serialisation across batches', () => {
  it('sums serials per line across batches and works out what is outstanding', () => {
    const ctx = testContext()
    const { orderId, batch, lineIds } = orderWithBatch(ctx)
    const [mppt, charger] = lineIds as [string, string]

    accepted(scan(ctx, batch.id, 'HQ2449AAAA1', mppt))
    accepted(scan(ctx, batch.id, 'HQ2449AAAA2', charger))
    finishBatch(ctx, batch.id)

    const second = startBatch(ctx, orderId, { stockRef: 'GRV 1182' })
    expect(second.batch.batchNumber).toBe(2)
    expect(second.batch.stockRef).toBe('GRV 1182')
    accepted(scan(ctx, second.batch.id, 'HQ2449AAAA3', mppt))

    const detail = getOrderDetail(ctx, orderId)!
    const byRef = Object.fromEntries(detail.lines.map((l) => [l.reference, l]))
    expect(byRef['SCC110020160R']).toMatchObject({ ordered: 3, serialised: 2, outstanding: 1 })
    expect(byRef['BPC120535034R']).toMatchObject({ ordered: 2, serialised: 1, outstanding: 1 })
    expect(byRef['ASS030530230']).toMatchObject({
      ordered: 4,
      serialised: 0,
      counted: 0,
      outstanding: 4,
      requiresSerial: false
    })
    expect(detail.batches.map((b) => [b.batchNumber, b.serialCount])).toEqual([
      [1, 2],
      [2, 1]
    ])
  })

  it('does not count voided serials as serialised', () => {
    const ctx = testContext()
    const { orderId, batch, lineIds } = orderWithBatch(ctx)
    const { serialId } = accepted(scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!))
    voidSerial(ctx, { serialId, reason: 'Unit failed bench test' })
    expect(getOrderDetail(ctx, orderId)!.lines[0]).toMatchObject({ serialised: 0, outstanding: 3 })
  })
})

describe('derived order status', () => {
  it('goes Open, Part serialised, Fully serialised, and Cancelled overrides all', () => {
    const ctx = testContext()
    const { orderId, batch, lineIds } = orderWithBatch(ctx, '1001', [
      line('SCC110020160R', 'SmartSolar MPPT 100/20', 2),
      line('ASS030530230', 'VE.Direct Cable 3m', 5)
    ])
    expect(getOrderSummary(ctx, orderId)!.status).toBe('Open')
    scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!)
    expect(getOrderSummary(ctx, orderId)!).toMatchObject({ status: 'Part serialised', outstanding: 6 })
    scan(ctx, batch.id, 'HQ2449AAAA2', lineIds[0]!)
    // The cable line (quantity only) holds the order back until it is counted.
    expect(getOrderSummary(ctx, orderId)!).toMatchObject({ status: 'Part serialised', outstanding: 5 })
    countUnits(ctx, { batchId: batch.id, lineId: lineIds[1]!, qty: 5 })
    expect(getOrderSummary(ctx, orderId)!).toMatchObject({ status: 'Fully serialised', outstanding: 0, done: 7 })
    cancelOrder(ctx, orderId)
    expect(getOrderSummary(ctx, orderId)!.status).toBe('Cancelled')
  })

  it('counts quantity-only lines toward the order: they stay outstanding until counted', () => {
    const ctx = testContext()
    const detail = createOrder(ctx, sampleOrder('1002', [line('ASS030530230', 'VE.Direct Cable 3m', 5)]))
    expect(detail.order).toMatchObject({ status: 'Open', units: 5, outstanding: 5 })
  })

  it('deriveStatus matches the table in the brief', () => {
    expect(deriveStatus({ cancelledAt: null, done: 0, outstanding: 4 })).toBe('Open')
    expect(deriveStatus({ cancelledAt: null, done: 1, outstanding: 3 })).toBe('Part serialised')
    expect(deriveStatus({ cancelledAt: null, done: 4, outstanding: 0 })).toBe('Fully serialised')
    expect(deriveStatus({ cancelledAt: '2026-12-12T12:00:00Z', done: 4, outstanding: 0 })).toBe('Cancelled')
  })
})

describe('a line cannot take more serials than it has outstanding', () => {
  it('reports the line as full when it is locked to that line', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    const charger = lineIds[1]!
    accepted(scan(ctx, batch.id, 'HQ2449AAAA1', charger))
    accepted(scan(ctx, batch.id, 'HQ2449AAAA2', charger))
    const outcome = scan(ctx, batch.id, 'HQ2449AAAA3', charger)
    expect(outcome).toMatchObject({ kind: 'line-full' })
    expect(outcome.kind === 'line-full' && outcome.message).toBe(
      'Blue Smart IP65s Charger 12/5 Retail is complete: all 2 are captured. Click another line, or press Alt+0 to release this one.'
    )
  })

  it('reports the order as complete when no line has anything outstanding', () => {
    const ctx = testContext()
    const { batch } = orderWithBatch(ctx, '1001', [line('SCC110020160R', 'SmartSolar MPPT 100/20', 1)])
    accepted(scan(ctx, batch.id, 'HQ2449AAAA1'))
    expect(scan(ctx, batch.id, 'HQ2449AAAA2')).toMatchObject({
      kind: 'order-full',
      message: 'Every line on order 1001 is complete. Finish the batch with F10.'
    })
  })

  it('is enforced by the database too, not only by the app', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx, '1001', [line('SCC110020160R', 'SmartSolar MPPT 100/20', 1)])
    accepted(scan(ctx, batch.id, 'HQ2449AAAA1'))
    expect(() =>
      ctx.db
        .prepare(
          `INSERT INTO serial_numbers (id, pc_id, batch_id, order_line_id, serial, scanned_at, entry_method)
           VALUES ('x', 'pc', ?, ?, 'HQ2449AAAA9', '2026-12-12T12:00:00Z', 'scan')`
        )
        .run(batch.id, lineIds[0])
    ).toThrow(/line is full/)
  })

  it('refuses to lower a quantity below the serials already captured', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!)
    scan(ctx, batch.id, 'HQ2449AAAA2', lineIds[0]!)
    expect(() => updateOrderLine(ctx, lineIds[0]!, { qtyOrdered: 1, description: 'SmartSolar MPPT 100/20' })).toThrow(
      /already has 2 serials\. Void 1 of them before lowering the quantity to 1\./
    )
    expect(
      updateOrderLine(ctx, lineIds[0]!, { qtyOrdered: 2, description: 'SmartSolar MPPT 100/20' }).lines[0]
    ).toMatchObject({
      ordered: 2,
      outstanding: 0
    })
  })
})

describe('matching a scan to a line', () => {
  it('uses the only line that can take it', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[1]!)
    scan(ctx, batch.id, 'HQ2449AAAA2', lineIds[1]!)
    // Charger line is full, cable is quantity only: the MPPT line is the only choice.
    expect(accepted(scan(ctx, batch.id, 'HQ2449AAAA3')).line.reference).toBe('SCC110020160R')
  })

  it('asks which line when several could take it, and saves nothing', () => {
    const ctx = testContext()
    const { orderId, batch } = orderWithBatch(ctx)
    const outcome = scan(ctx, batch.id, 'HQ2449AAAA1')
    expect(outcome.kind).toBe('choose-line')
    if (outcome.kind !== 'choose-line') return
    expect(outcome.choices.map((c) => [c.position, c.reference, c.outstanding])).toEqual([
      [1, 'SCC110020160R', 3],
      [2, 'BPC120535034R', 2]
    ])
    expect(listOrderSerials(ctx, orderId)).toEqual([])
  })

  it('will not lock onto a quantity-only line', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    expect(() => scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[2]!)).toThrow(/VE\.Direct Cable 3m is quantity only/)
  })
})

describe('serials are unique on this PC', () => {
  it('blocks a serial that is live on another order, naming the order and line', () => {
    const ctx = testContext()
    const first = orderWithBatch(ctx, '7542', [line('SCC110020160R', 'SmartSolar MPPT 100/20', 2)])
    accepted(scan(ctx, first.batch.id, 'HQ2449AB6Q2'))
    const second = orderWithBatch(ctx, '7561', [line('SCC110020160R', 'SmartSolar MPPT 100/20', 2)])
    expect(scan(ctx, second.batch.id, 'hq2449ab6q2 ')).toEqual({
      kind: 'duplicate',
      serial: 'HQ2449AB6Q2',
      message:
        'Serial HQ2449AB6Q2 is already on order 7542 (line: SmartSolar MPPT 100/20). Remove it there first or scan a different unit.'
    })
  })

  it('says when the duplicate is on the same order', () => {
    const ctx = testContext()
    const { batch } = orderWithBatch(ctx, '7561', [line('SCC110020160R', 'SmartSolar MPPT 100/20', 2)])
    accepted(scan(ctx, batch.id, 'HQ2449AB6Q2'))
    expect(scan(ctx, batch.id, 'HQ2449AB6Q2')).toMatchObject({
      kind: 'duplicate',
      message:
        'Serial HQ2449AB6Q2 is already on this order (batch 1, line: SmartSolar MPPT 100/20). Scan a different unit.'
    })
  })

  it('allows the serial again once the first record is voided', () => {
    const ctx = testContext()
    const first = orderWithBatch(ctx, '7542', [line('SCC110020160R', 'SmartSolar MPPT 100/20', 2)])
    const { serialId } = accepted(scan(ctx, first.batch.id, 'HQ2449AB6Q2'))
    voidSerial(ctx, { serialId, reason: 'Unit returned, sent on 7561 instead' })
    const second = orderWithBatch(ctx, '7561', [line('SCC110020160R', 'SmartSolar MPPT 100/20', 2)])
    expect(accepted(scan(ctx, second.batch.id, 'HQ2449AB6Q2')).serial).toBe('HQ2449AB6Q2')
  })
})

describe('serial format and wrong barcodes', () => {
  it('saves a serial that does not look like a Victron serial, with a warning', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    expect(accepted(scan(ctx, batch.id, 'BAT-778812', lineIds[0]!)).formatWarning).toBe(true)
    expect(accepted(scan(ctx, batch.id, 'HQ2449AB7KM', lineIds[0]!)).formatWarning).toBe(false)
  })

  it.each([
    ['a product reference', 'SCC110020160R'],
    ['a PrestaShop supplier reference on an order line', 'PIN121501100'],
    ['a 13-digit EAN', '8719076048124']
  ])('rejects %s as a product code and saves nothing', (_label, code) => {
    const ctx = testContext()
    const { orderId, batch, lineIds } = orderWithBatch(ctx)
    addOrderLine(ctx, orderId, {
      reference: 'PIN121501110',
      description: 'Phoenix Inverter 12/500 230V VE.Direct IEC',
      psSupplierReference: 'PIN121501100',
      qtyOrdered: 1
    })
    expect(scan(ctx, batch.id, code, lineIds[0]!)).toEqual({
      kind: 'product-code',
      serial: code,
      message: "That's the product code, scan the serial barcode."
    })
    expect(listOrderSerials(ctx, orderId)).toEqual([])
  })

  it('trims, upper-cases and strips configured scanner prefix and suffix', () => {
    expect(normaliseScan('  hq2449ab7km\r')).toBe('HQ2449AB7KM')
    expect(normaliseScan(']C1HQ2449AB7KM*', { stripPrefix: ']C1', stripSuffix: '*' })).toBe('HQ2449AB7KM')
    expect(normaliseScan('HQ2449 AB7KM')).toBe('HQ2449AB7KM')
  })

  it('ignores an empty scan', () => {
    const ctx = testContext()
    const { batch } = orderWithBatch(ctx)
    expect(scan(ctx, batch.id, '   ')).toEqual({ kind: 'empty' })
  })
})

describe('timestamps', () => {
  it('are stored in UTC ISO 8601', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    accepted(scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!))
    const stored = ctx.db.prepare('SELECT scanned_at FROM serial_numbers').get() as { scanned_at: string }
    expect(stored.scanned_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(batch.serialisedAt).toMatch(/Z$/)
  })
})

describe('batches', () => {
  it('needs a user name before capturing', () => {
    const ctx = testContext('')
    const detail = createOrder(ctx, sampleOrder())
    expect(() => startBatch(ctx, detail.order.id)).toThrow(/Set your name in Settings first/)
  })

  it('records who captured the batch and returns the open batch on a second F9', () => {
    const ctx = testContext('Thabo')
    const { orderId, batch } = orderWithBatch(ctx)
    expect(batch.capturedBy).toBe('Thabo')
    expect(startBatch(ctx, orderId)).toMatchObject({ resumed: true, batch: { id: batch.id } })
  })

  it('removes a batch finished with no serials instead of keeping it empty', () => {
    const ctx = testContext()
    const { orderId, batch } = orderWithBatch(ctx)
    expect(finishBatch(ctx, batch.id)).toEqual({ batch: null, removedEmpty: true })
    expect(getOrderDetail(ctx, orderId)!.batches).toEqual([])
  })

  it('refuses scans into a finished batch', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!)
    finishBatch(ctx, batch.id)
    expect(() => scan(ctx, batch.id, 'HQ2449AAAA2', lineIds[0]!)).toThrow(
      /Batch 1 is finished\. Start a new batch with F9\./
    )
  })

  it('will not start a batch when nothing is outstanding', () => {
    const ctx = testContext()
    const { orderId, batch } = orderWithBatch(ctx, '1001', [line('SCC110020160R', 'SmartSolar MPPT 100/20', 1)])
    scan(ctx, batch.id, 'HQ2449AAAA1')
    finishBatch(ctx, batch.id)
    expect(() => startBatch(ctx, orderId)).toThrow(/Nothing is outstanding on order 1001/)
  })
})

describe('units without serial numbers', () => {
  it('counts units on a serial-tracked line alongside its serials until the line is full', () => {
    const ctx = testContext()
    const { orderId, batch, lineIds } = orderWithBatch(ctx)
    const mppt = lineIds[0]!
    accepted(scan(ctx, batch.id, 'HQ2449AAAA1', mppt))
    const { line: after } = countUnits(ctx, { batchId: batch.id, lineId: mppt, qty: 2 })
    expect(after).toMatchObject({ ordered: 3, serialised: 1, counted: 2, outstanding: 0 })
    expect(scan(ctx, batch.id, 'HQ2449AAAA2', mppt)).toMatchObject({ kind: 'line-full' })
    expect(getOrderDetail(ctx, orderId)!.batches[0]).toMatchObject({ serialCount: 1, countedCount: 2 })
  })

  it('counts quantity-only lines and refuses more than is outstanding', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    const cable = lineIds[2]!
    expect(() => countUnits(ctx, { batchId: batch.id, lineId: cable, qty: 5 })).toThrow(
      'VE.Direct Cable 3m has 4 units still to capture. Enter 4 or fewer.'
    )
    countUnits(ctx, { batchId: batch.id, lineId: cable, qty: 4 })
    expect(() => countUnits(ctx, { batchId: batch.id, lineId: cable, qty: 1 })).toThrow(/is complete/)
    expect(() => countUnits(ctx, { batchId: batch.id, lineId: cable, qty: 0 })).toThrow()
  })

  it('refuses a count in a finished batch, and the database refuses an over-count on its own', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    countUnits(ctx, { batchId: batch.id, lineId: lineIds[2]!, qty: 1 })
    expect(() =>
      ctx.db
        .prepare(
          `INSERT INTO counted_units (id, pc_id, batch_id, order_line_id, qty, counted_at, counted_by)
           VALUES ('x', 'pc', ?, ?, 4, '2026-12-12T12:00:00Z', 'Stores')`
        )
        .run(batch.id, lineIds[2]!)
    ).toThrow(/line is full/)
    expect(() => ctx.db.prepare('UPDATE counted_units SET qty = 2').run()).toThrow(/only voided/)
    finishBatch(ctx, batch.id)
    expect(() => countUnits(ctx, { batchId: batch.id, lineId: lineIds[2]!, qty: 1 })).toThrow(/is finished/)
  })

  it('keeps a batch that holds only counted units when it is finished', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    countUnits(ctx, { batchId: batch.id, lineId: lineIds[2]!, qty: 2 })
    expect(finishBatch(ctx, batch.id)).toMatchObject({ removedEmpty: false })
  })

  it('undoes the newest entry, a count or a serial', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    accepted(scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!))
    const { count } = countUnits(ctx, { batchId: batch.id, lineId: lineIds[2]!, qty: 3 })
    expect(undoLastScan(ctx, batch.id)).toMatchObject({ kind: 'count', record: { id: count.id, qty: 3 } })
    expect(listBatchCounts(ctx, batch.id)).toEqual([])
    expect(undoLastScan(ctx, batch.id)).toMatchObject({ kind: 'serial', record: { serial: 'HQ2449AAAA1' } })
    expect(auditTrail(ctx, 'count', count.id).map((e) => e.action)).toEqual(['count', 'undo'])
  })

  it('voids a count with a reason, which frees the units again', () => {
    const ctx = testContext()
    const { orderId, batch, lineIds } = orderWithBatch(ctx)
    const { count } = countUnits(ctx, { batchId: batch.id, lineId: lineIds[2]!, qty: 4 })
    finishBatch(ctx, batch.id)
    lockBatch(ctx, batch.id)
    expect(() => undoLastScan(ctx, batch.id)).toThrow(/locked/)
    expect(() => voidCount(ctx, { countId: count.id, reason: 'no' })).toThrow(/reason/)
    voidCount(ctx, { countId: count.id, reason: 'Counted twice' })
    expect(getOrderDetail(ctx, orderId)!.lines[2]).toMatchObject({ counted: 0, outstanding: 4 })
    expect(() => voidCount(ctx, { countId: count.id, reason: 'Again' })).toThrow(/already voided/)
  })

  it('keeps counted units when the quantity is lowered or the line removed', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    countUnits(ctx, { batchId: batch.id, lineId: lineIds[2]!, qty: 3 })
    expect(() => updateOrderLine(ctx, lineIds[2]!, { qtyOrdered: 2, description: 'VE.Direct Cable 3m' })).toThrow(
      'VE.Direct Cable 3m already has 3 units counted. Void 1 of them before lowering the quantity to 2.'
    )
    expect(() => removeOrderLine(ctx, lineIds[2]!)).toThrow(/has units captured against it/)
  })
})

describe('undo last scan', () => {
  it('removes the newest serial in the batch and logs it', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    accepted(scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!))
    const { serialId } = accepted(scan(ctx, batch.id, 'HQ2449AAAA2', lineIds[0]!))
    expect((undoLastScan(ctx, batch.id)?.record as { serial?: string } | undefined)?.serial).toBe('HQ2449AAAA2')
    expect(listBatchSerials(ctx, batch.id).map((s) => s.serial)).toEqual(['HQ2449AAAA1'])
    expect(auditTrail(ctx, 'serial', serialId).map((e) => e.action)).toEqual(['undo'])
  })

  it('returns null when the batch has nothing to undo', () => {
    const ctx = testContext()
    const { batch } = orderWithBatch(ctx)
    expect(undoLastScan(ctx, batch.id)).toBeNull()
  })
})

describe('locking after export', () => {
  function lockedBatch() {
    const ctx = testContext()
    const setup = orderWithBatch(ctx)
    const { serialId } = accepted(scan(ctx, setup.batch.id, 'HQ2449AAAA1', setup.lineIds[0]!))
    finishBatch(ctx, setup.batch.id)
    lockBatch(ctx, setup.batch.id)
    return { ctx, ...setup, serialId }
  }

  it('needs the batch finished first', () => {
    const ctx = testContext()
    const { batch } = orderWithBatch(ctx)
    expect(() => lockBatch(ctx, batch.id)).toThrow(/still open\. Finish it with F10 before exporting/)
  })

  it('refuses undo and stock ref changes on a locked batch', () => {
    const { ctx, batch } = lockedBatch()
    expect(() => undoLastScan(ctx, batch.id)).toThrow(/Void the entry instead, with a reason/)
    expect(() => setBatchStockRef(ctx, batch.id, 'GRV 9')).toThrow(/locked/)
  })

  it('allows a correction as a void with a reason, kept in history and the audit log', () => {
    const { ctx, orderId, serialId } = lockedBatch()
    expect(() => voidSerial(ctx, { serialId, reason: ' ' })).toThrow()
    const voided = voidSerial(ctx, { serialId, reason: 'Wrong unit picked, swapped for HQ2449AAAA7' })
    expect(voided.voidReason).toBe('Wrong unit picked, swapped for HQ2449AAAA7')
    expect(listOrderSerials(ctx, orderId)[0]).toMatchObject({ serial: 'HQ2449AAAA1', voidReason: voided.voidReason })
    expect(auditTrail(ctx, 'serial', serialId)[0]).toMatchObject({
      action: 'void',
      user: 'Stores',
      after: { reason: 'Wrong unit picked, swapped for HQ2449AAAA7' }
    })
  })

  it('cannot be undone or bypassed in the database', () => {
    const { ctx, batch, serialId } = lockedBatch()
    expect(() => ctx.db.prepare('UPDATE serial_batches SET locked_at = NULL WHERE id = ?').run(batch.id)).toThrow(
      /stays locked/
    )
    expect(() => ctx.db.prepare('DELETE FROM serial_numbers WHERE id = ?').run(serialId)).toThrow(/locked/)
    expect(() => ctx.db.prepare("UPDATE serial_numbers SET serial = 'HQ0000XXXXX' WHERE id = ?").run(serialId)).toThrow(
      /only voided/
    )
  })
})

describe('orders', () => {
  it('cannot be deleted once they have serials, only cancelled and reopened', () => {
    const ctx = testContext()
    const { orderId, batch, lineIds } = orderWithBatch(ctx)
    scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!)
    expect(() => deleteOrder(ctx, orderId)).toThrow(
      'Order 1001 has serial batches, so it cannot be deleted. Cancel it instead.'
    )
    cancelOrder(ctx, orderId, 'Customer cancelled')
    expect(() => scan(ctx, batch.id, 'HQ2449AAAA2', lineIds[0]!)).toThrow()
    expect(reopenOrder(ctx, orderId).order.status).toBe('Part serialised')
  })

  it('can be deleted before any batch is started', () => {
    const ctx = testContext()
    const detail = createOrder(ctx, sampleOrder())
    deleteOrder(ctx, detail.order.id)
    expect(getOrderSummary(ctx, detail.order.id)).toBeNull()
  })

  it('keeps PrestaShop order IDs unique with a message that says what to do', () => {
    const ctx = testContext()
    createOrder(ctx, sampleOrder('7561'))
    expect(() => createOrder(ctx, sampleOrder('7561'))).toThrow(
      'Order 7561 is already in the app. Open it from the Orders list instead of adding it again.'
    )
  })

  it('stores invoice and delivery slip numbers without the PrestaShop # and normalises references', () => {
    const ctx = testContext()
    const detail = createOrder(ctx, sampleOrder())
    expect(detail.order).toMatchObject({ invoiceNo: 'TAXINVOICE000001', deliverySlipNo: 'DEL000001' })
    const edited = updateOrderHeader(ctx, detail.order.id, {
      psOrderId: '1001',
      psReference: 'abcdefghi',
      customerPo: 'PO-55'
    })
    expect(edited.order).toMatchObject({ psReference: 'ABCDEFGHI', customerPo: 'PO-55', invoiceNo: null })
  })

  it('keeps a line that has serials, even voided ones', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    const { serialId } = accepted(scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!))
    voidSerial(ctx, { serialId, reason: 'Wrong unit' })
    expect(() => removeOrderLine(ctx, lineIds[0]!)).toThrow(/has units captured against it/)
    expect(removeOrderLine(ctx, lineIds[2]!).lines).toHaveLength(2)
  })

  it('logs every change to the audit trail with the user and time', () => {
    const ctx = testContext('Naledi', tickingClock('2026-12-12T08:00:00.000Z'))
    const detail = createOrder(ctx, sampleOrder())
    cancelOrder(ctx, detail.order.id, 'Duplicate order')
    const trail = auditTrail(ctx, 'order', detail.order.id)
    expect(trail.map((e) => e.action)).toEqual(['create', 'cancel'])
    expect(trail[1]).toMatchObject({ user: 'Naledi', after: { reason: 'Duplicate order' } })
    expect(() => ctx.db.prepare('DELETE FROM audit_log').run()).toThrow(/append-only/)
    expect(() => ctx.db.prepare("UPDATE audit_log SET user = 'x'").run()).toThrow(/append-only/)
  })
})

describe('matching order lines to products', () => {
  it('creates a flagged order-import product for a reference that is not in the product list', () => {
    const ctx = testContext()
    createProduct(ctx, { reference: 'SCC110020160R', description: 'SmartSolar MPPT 100/20' }, 'pricelist')
    const detail = createOrder(ctx, sampleOrder())
    const byRef = Object.fromEntries(detail.lines.map((l) => [l.reference, l]))
    expect(byRef['SCC110020160R']!.unmatchedReference).toBe(false)
    expect(byRef['BPC120535034R']!.unmatchedReference).toBe(true)
    expect(getProductByReference(ctx, 'BPC120535034R')).toMatchObject({ source: 'order-import', requiresSerial: true })
  })

  it('makes ASS references quantity only and everything else serial-tracked by default', () => {
    const ctx = testContext()
    createOrder(ctx, sampleOrder())
    expect(getProductByReference(ctx, 'ASS030530230')!.requiresSerial).toBe(false)
    expect(getProductByReference(ctx, 'SCC110020160R')!.requiresSerial).toBe(true)
  })

  it('lets a product switch to quantity only, unless serials are already captured for it', () => {
    const ctx = testContext()
    const { batch, lineIds } = orderWithBatch(ctx)
    scan(ctx, batch.id, 'HQ2449AAAA1', lineIds[0]!)
    const mppt = getProductByReference(ctx, 'SCC110020160R')!
    expect(() => setRequiresSerial(ctx, mppt.id, false)).toThrow(/already has 1 serials captured/)
    const charger = getProductByReference(ctx, 'BPC120535034R')!
    expect(setRequiresSerial(ctx, charger.id, false).requiresSerial).toBe(false)
  })
})

describe('customers and POPIA', () => {
  it('exports and then anonymises a customer, keeping their orders and serials', () => {
    const ctx = testContext()
    const customer = createCustomer(ctx, {
      company: 'Test Installers (Pty) Ltd',
      contactPerson: 'A. Tester',
      vatNumber: '4000000001'
    })
    const detail = createOrder(ctx, { ...sampleOrder(), header: { psOrderId: '1001', customerId: customer.id } })
    const { batch } = startBatch(ctx, detail.order.id)
    scan(ctx, batch.id, 'HQ2449AAAA1', detail.lines[0]!.lineId)

    const exported = exportCustomerPersonalData(ctx, customer.id)
    expect(exported.customer.contactPerson).toBe('A. Tester')
    expect(exported.orders).toHaveLength(1)

    const anon = anonymiseCustomer(ctx, customer.id)
    expect(anon).toMatchObject({ contactPerson: null, vatNumber: null, email: null, phone: null })
    expect(anon.company).toMatch(/^Anonymised customer [0-9A-F]{6}$/)
    expect(getOrderDetail(ctx, detail.order.id)!.lines[0]!.serialised).toBe(1)
    const trail = auditTrail(ctx, 'customer', customer.id)
    expect(JSON.stringify(trail.at(-1))).not.toContain('A. Tester')
  })
})

describe('certificate numbers', () => {
  it('count up per PC code and year, SC-<PC code>-<year>-<NNNN>', () => {
    const ctx = testContext()
    const { orderId } = orderWithBatch(ctx)
    expect(nextDocumentNumber(ctx, 'ST1')).toBe('SC-ST1-2026-0001')
    const record = (docNumber: string) =>
      ctx.db
        .prepare(
          `INSERT INTO document_exports (id, pc_id, order_id, doc_type, format, doc_number, file_path, exported_at, exported_by)
           VALUES (?, 'pc', ?, 'certificate', 'pdf', ?, 'C:/x.pdf', '2026-12-12T12:00:00Z', 'Stores')`
        )
        .run(ctx.newId(), orderId, docNumber)
    record('SC-ST1-2026-0001')
    record('SC-ST1-2026-0002')
    record('SC-DP2-2026-0007')
    expect(nextDocumentNumber(ctx, 'ST1')).toBe('SC-ST1-2026-0003')
    expect(nextDocumentNumber(ctx, 'DP2')).toBe('SC-DP2-2026-0008')
  })

  it('takes the year in South African time', () => {
    const ctx = testContext('Stores', tickingClock('2026-12-31T22:30:00.000Z'))
    expect(nextDocumentNumber(ctx, 'ST1')).toBe('SC-ST1-2027-0001')
  })

  it('needs a valid PC code', () => {
    const ctx = testContext()
    expect(() => nextDocumentNumber(ctx, '')).toThrow(DomainError)
  })
})
