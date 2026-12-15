import { performance } from 'node:perf_hooks'
import { beforeAll, describe, expect, it } from 'vitest'
import type { DataContext } from '../../../src/main/data/context'
import { listOrders } from '../../../src/main/data/queries'
import { recordScan } from '../../../src/main/data/scans'
import { testContext } from './helpers'

// Section H: order search under 200 ms with 10,000 orders and 200,000 serials.
const ORDERS = 10_000
const LINES_PER_ORDER = 20
const LIMIT_MS = 200

let ctx: DataContext
let openBatchId = ''
const openLineIds: string[] = []

function seedVolume(target: DataContext) {
  const db = target.db
  const at = '2026-06-01T08:00:00.000Z'
  const products = Array.from({ length: 60 }, (_, i) => `SCC${String(110020160 + i).padStart(9, '0')}`)
  db.transaction(() => {
    const insertProduct = db.prepare(
      `INSERT INTO products (id, pc_id, reference, description, requires_serial, source, created_at, updated_at)
       VALUES (?, 'pc', ?, ?, 1, 'pricelist', ?, ?)`
    )
    products.forEach((ref, i) => insertProduct.run(`p${i}`, ref, `SmartSolar MPPT test ${i}`, at, at))
    const insertCustomer = db.prepare(
      `INSERT INTO customers (id, pc_id, company, created_at, updated_at) VALUES (?, 'pc', ?, ?, ?)`
    )
    for (let c = 0; c < 400; c++) insertCustomer.run(`c${c}`, `Installer ${c} (Pty) Ltd`, at, at)

    const insertOrder = db.prepare(
      `INSERT INTO orders (id, pc_id, ps_order_id, ps_reference, invoice_no, delivery_slip_no, customer_id, order_date, source, created_at, updated_at)
       VALUES (?, 'pc', ?, ?, ?, ?, ?, ?, 'pdf-import', ?, ?)`
    )
    const insertLine = db.prepare(
      `INSERT INTO order_lines (id, pc_id, order_id, product_id, ps_reference, description_as_ordered, qty_ordered, position, created_at, updated_at)
       VALUES (?, 'pc', ?, ?, ?, 'test line', 1, ?, ?, ?)`
    )
    const insertBatch = db.prepare(
      `INSERT INTO serial_batches (id, pc_id, order_id, batch_number, serialised_at, captured_by, finished_at)
       VALUES (?, 'pc', ?, 1, ?, 'Stores', ?)`
    )
    const insertSerial = db.prepare(
      `INSERT INTO serial_numbers (id, pc_id, batch_id, order_line_id, serial, scanned_at, entry_method)
       VALUES (?, 'pc', ?, ?, ?, ?, 'scan')`
    )
    for (let o = 0; o < ORDERS; o++) {
      const orderId = `o${o}`
      const date = new Date(Date.parse(at) + o * 60_000).toISOString()
      insertOrder.run(
        orderId,
        String(1000 + o),
        `REF${String(o).padStart(6, '0')}`,
        `TAXINVOICE${String(o).padStart(6, '0')}`,
        `DEL${String(o).padStart(6, '0')}`,
        `c${o % 400}`,
        date,
        date,
        date
      )
      // The newest order keeps its batch open for the scan timing test.
      const last = o === ORDERS - 1
      const batchId = last ? target.newId() : `b${o}`
      if (last) openBatchId = batchId
      insertBatch.run(batchId, orderId, date, last ? null : date)
      for (let l = 0; l < LINES_PER_ORDER; l++) {
        const lineId = last ? target.newId() : `l${o}-${l}`
        if (last) openLineIds.push(lineId)
        const ref = products[(o + l) % products.length]!
        insertLine.run(lineId, orderId, `p${(o + l) % products.length}`, ref, l + 1, date, date)
        // Every line serialised except the last line of every fourth order (part serialised).
        if (!(o % 4 === 0 && l === LINES_PER_ORDER - 1) && o !== ORDERS - 1) {
          insertSerial.run(
            `s${o}-${l}`,
            batchId,
            lineId,
            `HQ24${String(o).padStart(5, '0')}${String(l).padStart(2, '0')}`,
            date
          )
        }
      }
    }
  })()
  db.pragma('optimize')
}

function timed<T>(fn: () => T): { result: T; ms: number } {
  fn()
  const start = performance.now()
  const result = fn()
  return { result, ms: performance.now() - start }
}

describe(`order search with ${ORDERS.toLocaleString('en-ZA')} orders and ~200,000 serials`, () => {
  beforeAll(() => {
    ctx = testContext()
    seedVolume(ctx)
    const count = ctx.db.prepare('SELECT COUNT(*) AS n FROM serial_numbers').get() as { n: number }
    expect(count.n).toBeGreaterThanOrEqual(197_000)
  }, 120_000)

  it.each([
    ['first page, no search', {}],
    ['order ID', { query: '8765' }],
    ['reference prefix', { query: 'REF0099' }],
    ['invoice number', { query: 'TAXINVOICE004321' }],
    ['customer company', { query: 'Installer 37 ' }],
    ['product reference', { query: 'SCC110020199' }],
    ['serial', { query: 'HQ240543217' }],
    ['status filter', { status: 'Part serialised' as const }]
  ])(`%s answers in under ${LIMIT_MS} ms`, (_label, options) => {
    const { result, ms } = timed(() => listOrders(ctx, options))
    process.stdout.write(`timing: search by ${_label} ${ms.toFixed(1)} ms\n`)
    expect(result.rows.length).toBeGreaterThan(0)
    expect(ms).toBeLessThan(LIMIT_MS)
  })

  it('a scan is saved in well under the 500 ms that 2 scans per second allows', () => {
    const start = performance.now()
    for (let i = 0; i < 20; i++) {
      const outcome = recordScan(ctx, {
        batchId: openBatchId,
        code: `HQ2499ZZ${String(i).padStart(3, '0')}`,
        lineId: openLineIds[i]!,
        method: 'scan'
      })
      expect(outcome.kind).toBe('accepted')
    }
    const perScan = (performance.now() - start) / 20
    process.stdout.write(`timing: scan saved in ${perScan.toFixed(1)} ms at full volume\n`)
    expect(perScan).toBeLessThan(50)
  })
})
