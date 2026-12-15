import type { ParsedOrder, ParsedOrderLine } from '@shared/imports'

/**
 * Reads a PrestaShop 8 admin order page printed to PDF from the browser.
 *
 * Only what the documents need is read: order number and reference, date, company, VAT number,
 * contact name, private note, invoice and delivery slip numbers, and per line the product name,
 * reference, supplier reference and quantity. Email addresses, phone numbers, street addresses, prices
 * and the browser's header and footer (which carry the shop's admin link) are never read into the result.
 */

const TITLE = /^Order #(\d+)\s+([A-Z0-9]+)\s*$/
const DATE = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/
const REFERENCE = /^Reference number:\s*(\S+)(.*)$/
const SUPPLIER = /^Supplier reference:\s*(\S+)(.*)$/
// Unit price, quantity, available (may be negative), total, then the invoice number.
const AMOUNTS = /R-?[\d,]+\.\d{2}\s+(\d+)\s+-?\d+\s+R-?[\d,]+\.\d{2}/
const PRODUCTS_HEADING = /^Products \((\d+)\)$/
const VAT = /^Vat Number:\s*(.+)$/i

// Lines the browser prints at the top and bottom of each page.
const BROWSER_DATE_LINE = /^\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?:\s*[AP]M)?\s+Order #/i
const URL_LINE = /^https?:\/\//i

const TABLE_HEADER = new Set(['Product', 'Base', 'price', 'Tax included', 'Quantity Available Total', 'Invoice'])

/** Headings that end the block before them. */
const BLOCK_END =
  /^(Customer|Shipping address|Invoice address|Private note|Messages \(\d+\)|Products \(\d+\)|Status \(\d+\)|Documents \(\d+\)|Carriers \(\d+\)|Payment \(\d+\)|Merchandise returns?.*|For this customer group.*)$/

// The admin theme draws icons with a private-use font. Those glyphs carry no text.
const ICON_GLYPHS = /[\uE000-\uF8FF]/g
const clean = (s: string) => s.replace(ICON_GLYPHS, '').replace(/\s+/g, ' ').trim()

/** PrestaShop prints the shop's local time. South Africa has no daylight saving: UTC+2 all year. */
export function sastToUtcIso(day: string, month: string, year: string, h: string, m: string, s: string): string {
  const utc = Date.UTC(+year, +month - 1, +day, +h - 2, +m, +s)
  return new Date(utc).toISOString()
}

function blockAfter(lines: string[], heading: string): string[] {
  const start = lines.findIndex((l) => clean(l) === heading)
  if (start < 0) return []
  const out: string[] = []
  for (let i = start + 1; i < lines.length; i++) {
    const line = clean(lines[i] ?? '')
    if (BLOCK_END.test(line)) break
    out.push(line)
  }
  return out
}

/** Company, VAT number and contact name from the invoice address. Other address lines are dropped. */
function readInvoiceAddress(lines: string[]): Pick<ParsedOrder, 'company' | 'vatNumber' | 'contactName'> {
  const block = blockAfter(lines, 'Invoice address').filter((l) => l !== '')
  if (block.length === 0) return { company: null, vatNumber: null, contactName: null }
  const contactName = block[0] ?? null
  const vatIndex = block.findIndex((l) => VAT.test(l))
  const vatNumber = vatIndex >= 0 ? clean(VAT.exec(block[vatIndex] ?? '')?.[1] ?? '') || null : null
  // PrestaShop's address layout: name, company, VAT number, street... The company line is the one before
  // the VAT number, or the second line when it does not start like a street address.
  let company: string | null = null
  const second = block[1]
  if (vatIndex >= 2) company = block[vatIndex - 1] ?? null
  else if (second !== undefined && !/^\d/.test(second) && vatIndex !== 1) company = second
  return { company, vatNumber, contactName }
}

function readPrivateNote(lines: string[]): string | null {
  const start = lines.findIndex((l) => clean(l) === 'Private note')
  if (start < 0) return null
  const out: string[] = []
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i] ?? ''
    const line = clean(raw)
    if (BLOCK_END.test(line)) break
    if (BROWSER_DATE_LINE.test(line) || URL_LINE.test(line)) continue
    out.push(raw.replace(ICON_GLYPHS, '').trimEnd())
  }
  const note = out.join('\n').trim()
  return note === '' ? null : note
}

function readLines(lines: string[], warnings: string[]): ParsedOrderLine[] {
  const start = lines.findIndex((l) => PRODUCTS_HEADING.test(clean(l)))
  if (start < 0) return []
  const out: ParsedOrderLine[] = []
  let name: string[] = []
  let current: ParsedOrderLine | null = null

  const finish = () => {
    if (current) {
      if (current.quantity === null)
        warnings.push(`No quantity found for ${current.reference}. Enter it before saving.`)
      out.push(current)
    }
    current = null
  }
  const takeAmounts = (rest: string) => {
    const m = AMOUNTS.exec(rest)
    if (current && m && current.quantity === null) current.quantity = Number(m[1])
    return m !== null
  }

  for (let i = start + 1; i < lines.length; i++) {
    const line = clean(lines[i] ?? '')
    if (line === '' || TABLE_HEADER.has(line) || BROWSER_DATE_LINE.test(line) || URL_LINE.test(line)) continue
    if (/^For this customer group/.test(line) || /^Name Value$/.test(line) || /^Status \(\d+\)$/.test(line)) break

    const ref = REFERENCE.exec(line)
    if (ref) {
      finish()
      current = {
        description: clean(name.join(' ')),
        reference: (ref[1] ?? '').toUpperCase(),
        supplierReference: null,
        quantity: null
      }
      name = []
      takeAmounts(ref[2] ?? '')
      continue
    }
    const supplier = SUPPLIER.exec(line)
    if (supplier && current) {
      current.supplierReference = (supplier[1] ?? '').toUpperCase()
      takeAmounts(supplier[2] ?? '')
      continue
    }
    if (current && current.quantity === null && takeAmounts(line)) continue
    // Anything else is the next product's name, which may wrap over two lines.
    if (current && current.quantity !== null) finish()
    name.push(line)
  }
  finish()
  for (const line of out) {
    if (!line.description) {
      line.description = line.reference
      warnings.push(`No product name found for ${line.reference}.`)
    }
  }
  return out
}

export function parseOrderLines(lines: string[]): ParsedOrder {
  const warnings: string[] = []
  const title = lines.map(clean).find((l) => TITLE.test(l))
  const titleMatch = title ? TITLE.exec(title) : null
  if (!titleMatch) warnings.push('The order number was not found. Check that this is a PrestaShop order page.')

  let orderDate: string | null = null
  const dateIndex = lines.findIndex((l) => clean(l) === 'Date')
  const dateMatch = dateIndex >= 0 ? DATE.exec(clean(lines[dateIndex + 1] ?? '')) : null
  if (dateMatch)
    orderDate = sastToUtcIso(...(dateMatch.slice(1, 7) as [string, string, string, string, string, string]))
  else warnings.push('The order date was not found.')

  const documents = lines.map(clean)
  const invoice = documents.map((l) => /\bInvoice #(\S+)/.exec(l)?.[1]).find(Boolean) ?? null
  const slip = documents.map((l) => /\bDelivery slip #(\S+)/.exec(l)?.[1]).find(Boolean) ?? null

  const heading = documents.find((l) => PRODUCTS_HEADING.test(l))
  const expectedLines = heading ? Number(PRODUCTS_HEADING.exec(heading)![1]) : null
  const orderLines = readLines(lines, warnings)
  if (orderLines.length === 0) warnings.push('No product lines were found.')
  if (expectedLines !== null && expectedLines !== orderLines.length) {
    warnings.push(`The PDF says ${expectedLines} products but ${orderLines.length} were read. Check the lines below.`)
  }

  const address = readInvoiceAddress(lines)
  if (!address.company) warnings.push('No company name found in the invoice address. Enter the customer.')

  return {
    psOrderId: titleMatch?.[1] ?? null,
    psReference: titleMatch?.[2] ?? null,
    orderDate,
    ...address,
    privateNote: readPrivateNote(lines),
    invoiceNo: invoice,
    deliverySlipNo: slip,
    expectedLines,
    lines: orderLines,
    warnings
  }
}
