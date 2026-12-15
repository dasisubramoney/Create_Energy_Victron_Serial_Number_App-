// Read models built for the screens. Quantities are derived, as everywhere else.
import type { BatchSummary, CountRecord, OrderDetail, OrderSummary, ScanOutcome, SerialRecord } from './domain'

export interface SerialiseView {
  detail: OrderDetail
  /** The batch being captured, if one is open (started and not finished or locked). */
  openBatch: BatchSummary | null
  /** Live serials plus counted units per line in the open batch. */
  thisBatchByLine: Record<string, number>
  /** Live serials in the open batch, newest first. */
  batchSerials: SerialRecord[]
  /** Live counts (units without serial numbers) in the open batch, newest first. */
  batchCounts: CountRecord[]
  nextBatchNumber: number
}

export interface ScanResult {
  outcome: ScanOutcome
  view: SerialiseView
}

export interface CustomerOption {
  id: string
  company: string
  vatNumber: string | null
  contactPerson: string | null
}

export interface ProductOption {
  reference: string
  description: string
  requiresSerial: boolean
  source: 'pricelist' | 'manual' | 'order-import'
}

export interface OrderListResult {
  rows: OrderSummary[]
  total: number
  /** Set when the search text is a serial: the order that holds it. */
  serialMatch: { serial: string; orderId: string; voided: boolean } | null
}
