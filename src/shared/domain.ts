// Read models returned by the data layer. Quantities and status are always derived.

export type OrderStatus = 'Open' | 'Part serialised' | 'Fully serialised' | 'Cancelled'

export const ORDER_STATUSES: OrderStatus[] = ['Open', 'Part serialised', 'Fully serialised', 'Cancelled']

export interface LineProgress {
  lineId: string
  position: number
  productId: string
  reference: string
  psReference: string | null
  psSupplierReference: string | null
  description: string
  ordered: number
  requiresSerial: boolean
  /** Live serials on the line. */
  serialised: number
  /** Live units counted without a serial number. */
  counted: number
  /** ordered - serialised - counted, for every line. */
  outstanding: number
  /** The product was created from an order line because its reference is not in the price list. */
  unmatchedReference: boolean
}

export interface CustomerRecord {
  id: string
  company: string
  contactPerson: string | null
  email: string | null
  phone: string | null
  vatNumber: string | null
  address: string | null
  notes: string | null
  anonymisedAt: string | null
}

export interface OrderHeader {
  id: string
  psOrderId: string | null
  psReference: string | null
  invoiceNo: string | null
  deliverySlipNo: string | null
  customerPo: string | null
  customerId: string | null
  customerCompany: string | null
  orderDate: string | null
  psPrivateNote: string | null
  notes: string | null
  source: 'pdf-import' | 'manual'
  cancelledAt: string | null
  createdAt: string
}

export interface OrderSummary extends OrderHeader {
  status: OrderStatus
  /** Units ordered over all lines. */
  units: number
  /** Units captured: live serials plus live counted units. */
  done: number
  outstanding: number
  lineCount: number
}

export interface BatchSummary {
  id: string
  orderId: string
  batchNumber: number
  serialisedAt: string
  capturedBy: string
  stockRef: string | null
  notes: string | null
  finishedAt: string | null
  lockedAt: string | null
  serialCount: number
  voidedCount: number
  /** Live units counted without a serial number in this batch. */
  countedCount: number
}

/** Units of one line counted into a batch without serial numbers. */
export interface CountRecord {
  id: string
  batchId: string
  batchNumber: number
  lineId: string
  qty: number
  countedAt: string
  countedBy: string
  voidedAt: string | null
  voidReason: string | null
}

export interface SerialRecord {
  id: string
  batchId: string
  batchNumber: number
  lineId: string
  serial: string
  scannedAt: string
  entryMethod: 'scan' | 'typed' | 'import'
  voidedAt: string | null
  voidReason: string | null
}

/** What Ctrl+Z took off the open batch. */
export type UndoneEntry = { kind: 'serial'; record: SerialRecord } | { kind: 'count'; record: CountRecord }

/** A count saved with "No serial number", and the line as it now stands. */
export interface CountResult {
  count: CountRecord
  line: LineProgress
}

export interface OrderDetail {
  order: OrderSummary
  customer: CustomerRecord | null
  lines: LineProgress[]
  batches: BatchSummary[]
}

export interface ProductRecord {
  id: string
  reference: string
  description: string
  section: string | null
  pricelistEdition: string | null
  requiresSerial: boolean
  active: boolean
  source: 'pricelist' | 'manual' | 'order-import'
}

/** A line the scanner could put a serial on, offered when more than one fits. */
export interface LineChoice {
  lineId: string
  position: number
  reference: string
  description: string
  outstanding: number
}

export type ScanOutcome =
  | {
      kind: 'accepted'
      serialId: string
      serial: string
      line: LineProgress
      /** The code does not look like a Victron serial. Saved anyway. */
      formatWarning: boolean
    }
  | { kind: 'duplicate'; serial: string; message: string }
  | { kind: 'product-code'; serial: string; message: string }
  | { kind: 'line-full'; serial: string; message: string }
  | { kind: 'order-full'; serial: string; message: string }
  | { kind: 'choose-line'; serial: string; choices: LineChoice[] }
  | { kind: 'empty' }

export function deriveStatus(p: { cancelledAt: string | null; done: number; outstanding: number }): OrderStatus {
  if (p.cancelledAt) return 'Cancelled'
  if (p.outstanding === 0) return 'Fully serialised'
  if (p.done === 0) return 'Open'
  return 'Part serialised'
}
