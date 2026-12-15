// Certificates and serial lists. Built in main from the database; never edited by hand.
import type { BatchSummary, CountRecord, OrderSummary, SerialRecord } from './domain'

export type ExportFormat = 'pdf' | 'docx' | 'csv' | 'xlsx'
export type DocType = 'certificate' | 'serial-list'

export const docTypeOf = (format: ExportFormat): DocType =>
  format === 'pdf' || format === 'docx' ? 'certificate' : 'serial-list'

/** Letterhead details and export choices, from Settings. Empty fields are left off the document. */
export interface CompanySettings {
  name: string
  registrationNo: string
  vatNumber: string
  address: string
  phone: string
  email: string
  website: string
  /** Print the customer's contact name on certificates. Off until the client confirms. */
  printContactName: boolean
  /** Empty: Documents\Create Energy Serials. */
  exportFolder: string
}

export interface CertificateLine {
  position: number
  reference: string
  description: string
  requiresSerial: boolean
  ordered: number
  /** Live serials on this line across every batch, as of the export. */
  serialisedToDate: number
  /** Live units counted without serial numbers across every batch, as of the export. */
  countedToDate: number
  /** Units counted without serial numbers in the batches this document covers. */
  counted: number
  outstanding: number
  /** The serials this document lists for the line, in capture order. */
  serials: { serial: string; batchNumber: number }[]
}

export interface CertificateData {
  /** Null for a preview: the number is given only when the document is exported. */
  docNumber: string | null
  issuedAt: string
  issuedBy: string
  scope: { kind: 'order' } | { kind: 'batch'; batchNumber: number }
  company: Omit<CompanySettings, 'printContactName' | 'exportFolder'>
  order: {
    label: string
    psOrderId: string | null
    psReference: string | null
    invoiceNo: string | null
    deliverySlipNo: string | null
    customerPo: string | null
    orderDate: string | null
  }
  customer: { company: string; vatNumber: string | null; contactPerson: string | null } | null
  batches: {
    batchNumber: number
    serialisedAt: string
    capturedBy: string
    stockRef: string | null
    serials: number
    /** Units counted without serial numbers. */
    counted: number
  }[]
  lines: CertificateLine[]
  /** Lines with units still to follow, for the summary near the top. */
  outstanding: { reference: string; description: string; outstanding: number }[]
  serialsListed: number
  /** Units without serial numbers in the batches this document covers. */
  unitsCounted: number
}

export interface ExportRecord {
  id: string
  orderId: string
  batchId: string | null
  batchNumber: number | null
  docType: DocType
  format: ExportFormat
  /** Empty for serial lists: only certificates take a number. */
  docNumber: string
  fileName: string
  exportedAt: string
  exportedBy: string
}

export interface ExportResult {
  record: ExportRecord
  filePath: string
  lockedBatches: number[]
}

export interface ExportScreen {
  order: OrderSummary
  batches: BatchSummary[]
  history: ExportRecord[]
  exportFolder: string
  /** The next certificate number, as it would be given now. */
  nextDocNumber: string | null
  problem: string | null
}

export interface OrderHistory {
  batches: BatchSummary[]
  serials: SerialRecord[]
  counts: CountRecord[]
}
