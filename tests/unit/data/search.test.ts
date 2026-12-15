import { describe, expect, it } from 'vitest'
import { finishBatch, startBatch } from '../../../src/main/data/batches'
import { cancelOrder, createOrder } from '../../../src/main/data/orders'
import { createCustomer } from '../../../src/main/data/customers'
import { getOrderSummary, listOrders } from '../../../src/main/data/queries'
import { recordScan, voidSerial } from '../../../src/main/data/scans'
import { countUnits } from '../../../src/main/data/counts'
import { line, testContext } from './helpers'

function seed() {
  const ctx = testContext()
  const solar = createCustomer(ctx, { company: 'Karoo Solar Installers' })
  const marine = createCustomer(ctx, { company: 'Coastal Marine Electrics' })
  const a = createOrder(ctx, {
    header: { psOrderId: '7561', psReference: 'RLSKKKIPQ', invoiceNo: 'TAXINVOICE007299', customerId: solar.id },
    lines: [line('SCC110020160R', 'SmartSolar MPPT 100/20', 2)],
    source: 'manual'
  })
  const b = createOrder(ctx, {
    header: {
      psOrderId: '7562',
      psReference: 'VRYTZQYBM',
      deliverySlipNo: 'DEL007080',
      customerPo: 'PO-4471',
      customerId: marine.id
    },
    lines: [line('PIN121501110', 'Phoenix Inverter 12/500 230V VE.Direct IEC', 2)],
    source: 'manual'
  })
  const c = createOrder(ctx, {
    header: { psOrderId: '7563', psReference: 'QWERTYUIO', customerId: solar.id },
    lines: [line('ASS030530230', 'VE.Direct Cable 3m', 3)],
    source: 'manual'
  })
  const batch = startBatch(ctx, a.order.id).batch
  recordScan(ctx, { batchId: batch.id, code: 'HQ2449AB7KM', method: 'scan' })
  finishBatch(ctx, batch.id)
  // The cable has no serial numbers: it is counted.
  const counted = startBatch(ctx, c.order.id).batch
  countUnits(ctx, { batchId: counted.id, lineId: c.lines[0]!.lineId, qty: 3 })
  finishBatch(ctx, counted.id)
  return { ctx, a: a.order.id, b: b.order.id, c: c.order.id }
}

const ids = (r: ReturnType<typeof listOrders>) => r.rows.map((o) => o.psOrderId)

describe('order search', () => {
  it('lists every order, newest first, with derived status and outstanding count', () => {
    const { ctx } = seed()
    const result = listOrders(ctx)
    expect(result.total).toBe(3)
    expect(result.rows.map((o) => [o.psOrderId, o.status, o.outstanding])).toEqual([
      ['7563', 'Fully serialised', 0],
      ['7562', 'Open', 2],
      ['7561', 'Part serialised', 1]
    ])
  })

  it.each([
    ['order ID', '7562', ['7562']],
    ['reference prefix', 'RLSK', ['7561']],
    ['invoice number', '007299', ['7561']],
    ['delivery slip', 'DEL007080', ['7562']],
    ['customer PO', 'po-4471', ['7562']],
    ['customer company', 'karoo', ['7563', '7561']],
    ['product reference', 'PIN1215', ['7562']],
    ['nothing', 'ZZZ999', []]
  ])('finds by %s', (_label, query, expected) => {
    const { ctx } = seed()
    expect(ids(listOrders(ctx, { query }))).toEqual(expected)
  })

  it('jumps from a serial to its order', () => {
    const { ctx, a } = seed()
    const result = listOrders(ctx, { query: ' hq2449ab7km ' })
    expect(ids(result)).toEqual(['7561'])
    expect(result.serialMatch).toEqual({ serial: 'HQ2449AB7KM', orderId: a, voided: false })
  })

  it('still finds a voided serial, marked as voided', () => {
    const { ctx } = seed()
    const serial = ctx.db.prepare("SELECT id FROM serial_numbers WHERE serial = 'HQ2449AB7KM'").get() as { id: string }
    voidSerial(ctx, { serialId: serial.id, reason: 'Returned' })
    expect(listOrders(ctx, { query: 'HQ2449AB7KM' }).serialMatch?.voided).toBe(true)
  })

  it('filters by status, combined with a search', () => {
    const { ctx, b } = seed()
    cancelOrder(ctx, b)
    expect(ids(listOrders(ctx, { status: 'Cancelled' }))).toEqual(['7562'])
    expect(ids(listOrders(ctx, { status: 'Part serialised' }))).toEqual(['7561'])
    expect(ids(listOrders(ctx, { query: 'karoo', status: 'Fully serialised' }))).toEqual(['7563'])
  })

  it('pages through results and reports the total', () => {
    const { ctx } = seed()
    const page = listOrders(ctx, { limit: 2, offset: 2 })
    expect(page.total).toBe(3)
    expect(ids(page)).toEqual(['7561'])
  })

  it('agrees with the single-order summary on status and quantities', () => {
    const { ctx } = seed()
    for (const row of listOrders(ctx).rows) {
      const single = getOrderSummary(ctx, row.id)!
      expect(row).toEqual(single)
    }
  })
})
