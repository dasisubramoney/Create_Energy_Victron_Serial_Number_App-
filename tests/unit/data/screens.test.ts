import { describe, expect, it } from 'vitest'
import type { OrderSave } from '../../../src/shared/schemas/screens'
import { createOrder } from '../../../src/main/data/orders'
import { recordScan } from '../../../src/main/data/scans'
import { saveOrder, searchCustomers, searchProducts, serialiseView } from '../../../src/main/data/screens'
import { startBatch, finishBatch } from '../../../src/main/data/batches'
import { createProduct } from '../../../src/main/data/products'
import { getScannerSettings, updateScannerSettings, ensurePcIdentity } from '../../../src/main/settings'
import { orderWithBatch, sampleOrder, testContext } from './helpers'

const RULES = { stripPrefix: '', stripSuffix: '' }

const form = (over: Partial<OrderSave> = {}): OrderSave => ({
  orderId: null,
  header: { psOrderId: '2001', psReference: 'TESTREFAC', invoiceNo: 'TAXINVOICE000010' },
  customer: { company: 'Example Solar (Pty) Ltd', vatNumber: '4000000001', contactPerson: 'Pieter Example' },
  lines: [
    { reference: 'SCC110020160R', description: 'SmartSolar MPPT 100/20', qtyOrdered: 2 },
    { reference: 'ASS030530230', description: 'VE.Direct Cable 3m', qtyOrdered: 5 }
  ],
  ...over
})

describe('order edit form', () => {
  it('creates a manual order with a new customer', () => {
    const ctx = testContext()
    const detail = saveOrder(ctx, form())
    expect(detail.order).toMatchObject({
      psOrderId: '2001',
      source: 'manual',
      customerCompany: 'Example Solar (Pty) Ltd'
    })
    expect(detail.lines.map((l) => [l.reference, l.ordered, l.requiresSerial])).toEqual([
      ['SCC110020160R', 2, true],
      ['ASS030530230', 5, false]
    ])
  })

  it('refuses a new order with no lines', () => {
    expect(() => saveOrder(testContext(), form({ lines: [] }))).toThrow(/at least one line/)
  })

  it('updates header, changes, adds and removes lines in one save', () => {
    const ctx = testContext()
    const created = saveOrder(ctx, form())
    const [mppt] = created.lines
    const saved = saveOrder(
      ctx,
      form({
        orderId: created.order.id,
        header: { psOrderId: '2001', psReference: 'TESTREFAC', invoiceNo: 'TAXINVOICE000011', customerPo: 'PO-77' },
        lines: [
          {
            lineId: mppt!.lineId,
            reference: 'SCC110020160R',
            description: 'SmartSolar MPPT 100/20 (up to 48V)',
            qtyOrdered: 4
          },
          { reference: 'PIN121801210', description: 'Phoenix 12/800', qtyOrdered: 1 }
        ]
      })
    )
    expect(saved.order).toMatchObject({ invoiceNo: 'TAXINVOICE000011', customerPo: 'PO-77' })
    expect(saved.lines.map((l) => [l.reference, l.ordered, l.description])).toEqual([
      ['SCC110020160R', 4, 'SmartSolar MPPT 100/20 (up to 48V)'],
      ['PIN121801210', 1, 'Phoenix 12/800']
    ])
  })

  it('keeps the PrestaShop private note as imported', () => {
    const ctx = testContext()
    const created = createOrder(ctx, {
      ...sampleOrder('2002'),
      header: { psOrderId: '2002', psPrivateNote: 'We owe 2x MPPT' }
    })
    const saved = saveOrder(
      ctx,
      form({
        orderId: created.order.id,
        header: { psOrderId: '2002', psPrivateNote: 'changed' },
        lines: created.lines.map((l) => ({
          lineId: l.lineId,
          reference: l.reference,
          description: l.description,
          qtyOrdered: l.ordered
        }))
      })
    )
    expect(saved.order.psPrivateNote).toBe('We owe 2x MPPT')
  })

  it('rolls everything back when one change breaks a rule', () => {
    const ctx = testContext()
    const { orderId, batch, detail } = orderWithBatch(ctx, '2003')
    recordScan(ctx, { batchId: batch.id, code: 'HQ2350AAAA1', lineId: detail.lines[0]!.lineId, method: 'scan' }, RULES)
    const lines = detail.lines.map((l) => ({
      lineId: l.lineId,
      reference: l.reference,
      description: l.description,
      qtyOrdered: l.ordered
    }))
    expect(() =>
      saveOrder(ctx, form({ orderId, header: { psOrderId: '2003', invoiceNo: 'CHANGED' }, lines: lines.slice(1) }))
    ).toThrow(/has units captured/)
    expect(serialiseView(ctx, orderId).detail.order.invoiceNo).toBe('TAXINVOICE000001')
  })

  it('refuses to change the reference of a saved line', () => {
    const ctx = testContext()
    const created = saveOrder(ctx, form())
    const lines = created.lines.map((l) => ({
      lineId: l.lineId,
      reference: l.reference,
      description: l.description,
      qtyOrdered: l.ordered
    }))
    lines[0]!.reference = 'SCC110030210'
    expect(() => saveOrder(ctx, form({ orderId: created.order.id, lines }))).toThrow(/cannot change/)
  })

  it('reuses the customer and brings its contact up to date', () => {
    const ctx = testContext()
    const first = saveOrder(ctx, form())
    const second = saveOrder(
      ctx,
      form({
        header: { psOrderId: '2004' },
        customer: { company: 'example solar (pty) ltd', vatNumber: '4000000001', contactPerson: 'New Contact' }
      })
    )
    expect(second.order.customerId).toBe(first.order.customerId)
    expect(second.customer?.contactPerson).toBe('New Contact')
    expect(searchCustomers(ctx, 'solar').map((c) => c.company)).toHaveLength(1)
  })
})

describe('serialise view', () => {
  it('shows the open batch, its serials newest first and counts per line', () => {
    const ctx = testContext()
    const { orderId, batch, lineIds } = orderWithBatch(ctx, '2005')
    recordScan(ctx, { batchId: batch.id, code: 'HQ2350AAAA1', lineId: lineIds[0]!, method: 'scan' }, RULES)
    recordScan(ctx, { batchId: batch.id, code: 'HQ2350AAAA2', lineId: lineIds[1]!, method: 'typed' }, RULES)
    recordScan(ctx, { batchId: batch.id, code: 'HQ2350AAAA3', lineId: lineIds[0]!, method: 'scan' }, RULES)
    const view = serialiseView(ctx, orderId)
    expect(view.openBatch?.id).toBe(batch.id)
    expect(view.batchSerials.map((s) => s.serial)).toEqual(['HQ2350AAAA3', 'HQ2350AAAA2', 'HQ2350AAAA1'])
    expect(view.thisBatchByLine).toEqual({ [lineIds[0]!]: 2, [lineIds[1]!]: 1 })
    expect(view.nextBatchNumber).toBe(2)

    finishBatch(ctx, batch.id)
    const after = serialiseView(ctx, orderId)
    expect(after.openBatch).toBeNull()
    expect(after.batchSerials).toEqual([])
    const { batch: second } = startBatch(ctx, orderId)
    expect(second.batchNumber).toBe(2)
  })

  it('finds products by reference prefix or description', () => {
    const ctx = testContext()
    createProduct(ctx, { reference: 'SCC110020160R', description: 'SmartSolar MPPT 100/20' })
    expect(searchProducts(ctx, 'scc11').map((p) => p.reference)).toEqual(['SCC110020160R'])
    expect(searchProducts(ctx, 'mppt').map((p) => p.reference)).toEqual(['SCC110020160R'])
    expect(searchProducts(ctx, '')).toEqual([])
  })
})

describe('scanner settings', () => {
  it('stores the prefix and suffix the scanner adds, and they are stripped from scans', () => {
    const ctx = testContext()
    ensurePcIdentity(ctx.db, 'Test PC')
    expect(getScannerSettings(ctx.db)).toEqual({ stripPrefix: '', stripSuffix: '' })
    updateScannerSettings(ctx.db, { stripPrefix: ']C1', stripSuffix: '#' })
    const rules = getScannerSettings(ctx.db)
    const { batch } = orderWithBatch(ctx, '2006', [{ reference: 'SCC110020160R', description: 'MPPT', qtyOrdered: 1 }])
    const outcome = recordScan(ctx, { batchId: batch.id, code: ']C1hq2350aaaa9#', method: 'scan' }, rules)
    expect(outcome).toMatchObject({ kind: 'accepted', serial: 'HQ2350AAAA9' })
    expect(() => updateScannerSettings(ctx.db, { stripPrefix: 'x'.repeat(11), stripSuffix: '' })).toThrow()
  })
})
