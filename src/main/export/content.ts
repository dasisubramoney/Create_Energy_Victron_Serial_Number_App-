// Wording shared by the PDF and Word certificates, so the two always say the same thing.
import type { CertificateData } from '@shared/documents'
import { formatDisplayDate, formatDisplayTime } from '@shared/time'

export const TITLE = 'Serial number certificate'

/** Company lines for the letterhead, empty ones left out. */
export function letterheadLines(d: CertificateData): string[] {
  const c = d.company
  return [
    c.address,
    [c.phone && `Tel ${c.phone}`, c.email, c.website].filter(Boolean).join('   '),
    [c.registrationNo && `Reg. no. ${c.registrationNo}`, c.vatNumber && `VAT no. ${c.vatNumber}`]
      .filter(Boolean)
      .join('   ')
  ].filter((line) => line.trim() !== '')
}

export function docNumberText(d: CertificateData): string {
  return d.docNumber ?? 'Preview, not issued'
}

export function scopeText(d: CertificateData): string {
  const order = d.order.psOrderId ? `order ${d.order.psOrderId}` : d.order.label
  return d.scope.kind === 'batch' ? `Batch ${d.scope.batchNumber} of ${order}` : `Full ${order}`
}

export function issuedText(d: CertificateData): string {
  return `Issued ${formatDisplayTime(d.issuedAt)} by ${d.issuedBy}`
}

const value = (v: string | null | undefined) => (v && v.trim() ? v : '')

export function orderFields(d: CertificateData): [string, string][] {
  const o = d.order
  return [
    ['Order ID', value(o.psOrderId)],
    ['Order reference', value(o.psReference)],
    ['Invoice', value(o.invoiceNo)],
    ['Delivery slip', value(o.deliverySlipNo)],
    ['Customer PO', value(o.customerPo)],
    ['Order date', o.orderDate ? formatDisplayDate(o.orderDate) : '']
  ].filter(([, v]) => v !== '') as [string, string][]
}

export function customerFields(d: CertificateData): [string, string][] {
  if (!d.customer) return [['Customer', 'Not recorded']]
  return [
    ['Customer', d.customer.company],
    ['VAT number', value(d.customer.vatNumber)],
    ['Contact', value(d.customer.contactPerson)]
  ].filter(([, v]) => v !== '') as [string, string][]
}

export function outstandingIntro(d: CertificateData): string {
  if (d.outstanding.length === 0) return 'Nothing outstanding. Every line on this order is complete.'
  const units = d.outstanding.reduce((n, l) => n + l.outstanding, 0)
  return `${units} ${units === 1 ? 'unit' : 'units'} on ${d.outstanding.length} ${d.outstanding.length === 1 ? 'line' : 'lines'} still to follow.`
}

const units = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`

export const BATCH_HEADERS = ['Batch', 'Serialised', 'Stock ref', 'Captured by', 'Serials', 'No serial']

export function batchRow(b: CertificateData['batches'][number]): string[] {
  return [
    String(b.batchNumber),
    formatDisplayTime(b.serialisedAt),
    b.stockRef ?? '',
    b.capturedBy,
    String(b.serials),
    String(b.counted)
  ]
}

/** Several batches: each serial shows its batch number. One batch: no need. */
export function showBatchOnSerials(d: CertificateData): boolean {
  return d.batches.length > 1
}

/** The counts under a serial-tracked line's heading. */
export function lineSummaryParts(l: CertificateData['lines'][number]): string[] {
  return [
    `Ordered ${l.ordered}`,
    `Serialised to date ${l.serialisedToDate}`,
    ...(l.countedToDate > 0 ? [`Without serial to date ${l.countedToDate}`] : []),
    `Outstanding ${l.outstanding}`,
    `Listed here ${l.serials.length}`
  ]
}

export function lineSummary(l: CertificateData['lines'][number]): string {
  return lineSummaryParts(l).join('   ')
}

/** Under a serial-tracked line's serials, when some of its units in this document came without one. */
export function countedText(l: CertificateData['lines'][number]): string | null {
  return l.counted > 0 ? `Plus ${units(l.counted)} without serial numbers in this document.` : null
}

export const NO_SERIALS_TEXT = 'No serials for this line in this document.'

export function listedText(d: CertificateData): string {
  const serials = `${d.serialsListed} serial ${d.serialsListed === 1 ? 'number' : 'numbers'}`
  const counted = d.unitsCounted > 0 ? ` and ${units(d.unitsCounted)} without serial numbers` : ''
  const batches = showBatchOnSerials(d) ? ' B1, B2 and so on give the batch each unit was serialised in.' : ''
  return `${serials}${counted} listed.${batches}`
}

export const QTY_HEADERS = ['Reference', 'Product', 'Ordered', 'Supplied here', 'Outstanding']

export function qtyRow(l: CertificateData['lines'][number]): string[] {
  return [l.reference, l.description, String(l.ordered), String(l.counted), String(l.outstanding)]
}

export const QTY_NOTE =
  'These items are supplied by quantity and carry no serial numbers. Supplied here counts the units in this document.'

export const SERIAL_COLUMNS = 5

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export function footerText(d: CertificateData): string {
  return `${TITLE} ${docNumberText(d)}   ${scopeText(d)}`
}
