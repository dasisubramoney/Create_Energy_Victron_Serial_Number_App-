import Database from 'better-sqlite3'
import { bundledMigrations } from '../../../src/main/db/bundled-migrations'
import { configure } from '../../../src/main/db/connection'
import { runMigrations } from '../../../src/main/db/migrate'
import { createContext, type DataContext } from '../../../src/main/data/context'
import { createOrder } from '../../../src/main/data/orders'
import { startBatch } from '../../../src/main/data/batches'
import type { NewOrderInput, OrderLineInput } from '../../../src/shared/schemas/orders'

/** A clock that moves one second per call, starting 12 Dec 2026 12:00 UTC. */
export function tickingClock(startIso = '2026-12-12T12:00:00.000Z'): () => string {
  let t = Date.parse(startIso)
  return () => {
    const iso = new Date(t).toISOString()
    t += 1000
    return iso
  }
}

export function testContext(user = 'Stores', now = tickingClock()): DataContext {
  const db = new Database(':memory:')
  configure(db)
  runMigrations(db, bundledMigrations, now)
  return createContext(db, '01938a6e-0000-7000-8000-000000000001', user, now)
}

export const line = (reference: string, description: string, qtyOrdered: number): OrderLineInput => ({
  reference,
  description,
  qtyOrdered
})

/** Order with one MPPT line (3), one charger line (2) and a cable (qty only, 4). */
export function sampleOrder(psOrderId = '1001', lines?: OrderLineInput[]): NewOrderInput {
  return {
    header: { psOrderId, psReference: 'TESTREFAA', invoiceNo: '#TAXINVOICE000001', deliverySlipNo: '#DEL000001' },
    lines: lines ?? [
      line('SCC110020160R', 'SmartSolar MPPT 100/20 (up to 48V) Retail', 3),
      line('BPC120535034R', 'Blue Smart IP65s Charger 12/5 Retail', 2),
      line('ASS030530230', 'VE.Direct Cable 3m', 4)
    ],
    source: 'manual'
  }
}

export function orderWithBatch(ctx: DataContext, psOrderId = '1001', lines?: OrderLineInput[]) {
  const detail = createOrder(ctx, sampleOrder(psOrderId, lines))
  const { batch } = startBatch(ctx, detail.order.id)
  return { detail, orderId: detail.order.id, batch, lineIds: detail.lines.map((l) => l.lineId) }
}
