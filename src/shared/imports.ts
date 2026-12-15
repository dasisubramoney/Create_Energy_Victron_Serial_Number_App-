// Shapes shared by the importers in main and the review screens in the renderer.
// Prices are never read: the app records serials against quantities only.

/** One product as read from a price list file. */
export interface PricelistProduct {
  reference: string
  description: string
  /** The heading the product is listed under, e.g. SOLAR CHARGE CONTROLLERS. */
  section: string | null
  /** PDF page, or spreadsheet row number. */
  at: number
}

export interface PricelistMerged {
  reference: string
  description: string
  count: number
  sections: string[]
}

export interface PricelistSkipped {
  code: string
  at: number | null
  reason: string
}

/** Everything read from a price list file, before it is compared with the products in the app. */
export interface PricelistParse {
  format: 'pdf' | 'xlsx' | 'csv'
  edition: string | null
  /** PDF pages, or 0 for a spreadsheet. */
  pages: number
  /** Article numbers found, including merged repeats and skipped codes. */
  rowsRead: number
  merged: PricelistMerged[]
  skipped: PricelistSkipped[]
  products: PricelistProduct[]
}

export interface PricelistSuggestion {
  reference: string
  description: string
  why: string
}

/** The dry-run report. Nothing is written until the user applies it. */
export interface PricelistReport {
  token: string
  fileName: string
  fileSha256: string
  format: PricelistParse['format']
  edition: string | null
  pages: number
  rowsRead: number
  merged: PricelistMerged[]
  skipped: PricelistSkipped[]
  uniqueProducts: number
  startingAss: number
  added: { reference: string; description: string; section: string | null; requiresSerial: boolean }[]
  changed: {
    reference: string
    before: { description: string; section: string | null }
    after: { description: string; section: string | null }
  }[]
  /** Products marked inactive earlier that are back in this list. */
  reactivated: { reference: string; description: string }[]
  /** Products added by hand or from an order that this list now includes. */
  nowListed: { reference: string; description: string; source: 'manual' | 'order-import' }[]
  /** Price list products in the app that this list no longer has. Never deleted. */
  missing: { reference: string; description: string; section: string | null; orderLines: number }[]
  /** References from imported orders that are not in this list. */
  unmatched: {
    reference: string
    description: string
    orderLines: number
    hasSerials: boolean
    suggestions: PricelistSuggestion[]
  }[]
  unchanged: number
  previousEdition: string | null
  alreadyApplied: { appliedAt: string; appliedBy: string } | null
}

export interface PricelistApplied {
  importId: string
  edition: string | null
  added: number
  changed: number
  deactivated: number
  mapped: number
}

/** A field read from an order PDF, with a note when the reader was unsure. */
export interface ParsedOrderLine {
  description: string
  reference: string
  supplierReference: string | null
  /** Null when the quantity could not be read. The review screen asks for it. */
  quantity: number | null
}

export interface ParsedOrder {
  psOrderId: string | null
  psReference: string | null
  /** UTC ISO 8601, converted from the PrestaShop date in South African time. */
  orderDate: string | null
  company: string | null
  vatNumber: string | null
  contactName: string | null
  privateNote: string | null
  invoiceNo: string | null
  deliverySlipNo: string | null
  /** The product count printed in the PDF heading, to check nothing was missed. */
  expectedLines: number | null
  lines: ParsedOrderLine[]
  warnings: string[]
}

export type OrderLineMatch =
  /** The reference is a product in the app. */
  | { kind: 'listed'; productReference: string; productDescription: string; requiresSerial: boolean }
  /** The reference was mapped to another product earlier. */
  | { kind: 'alias'; productReference: string; productDescription: string; requiresSerial: boolean }
  /** Added from an earlier order and still not in the price list. */
  | { kind: 'unlisted'; productReference: string; productDescription: string; requiresSerial: boolean }
  /** Not a known product yet: saving creates it and flags it as not in the price list. */
  | { kind: 'new'; requiresSerial: boolean }

export interface OrderImportLine extends ParsedOrderLine {
  match: OrderLineMatch
  /** PrestaShop's supplier reference differs from its reference. Shown, never fixed silently. */
  supplierDiffers: boolean
  /** When the order is already in the app: this reference is already on it. */
  existing: { quantity: number } | null
}

export interface OrderImportPreview {
  token: string
  fileName: string
  fileSha256: string
  order: ParsedOrder
  lines: OrderImportLine[]
  /** A customer already in the app with the same VAT number or company. */
  customer: { id: string; company: string; vatNumber: string | null } | null
  /** The order is already in the app: only new lines can be added. */
  existingOrder: { id: string; label: string } | null
}

export interface OrderImportSaved {
  orderId: string
  label: string
  linesAdded: number
  created: boolean
}
