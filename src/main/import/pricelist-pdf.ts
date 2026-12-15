import type { PricelistMerged, PricelistParse, PricelistProduct, PricelistSkipped } from '@shared/imports'
import type { PdfText, PdfTextItem } from './pdf-text'

/**
 * Reads the Victron price list PDF (format of the 2026-Q4 ZAR edition).
 *
 * Each product is one table row: description, article number, dimensions, availability ticks,
 * weight and price. The parser works on rows rather than on the brief's article-number pattern alone,
 * because some products have codes outside that pattern (Skylla-TG `SDTG2400301`, Skylla Control
 * `SDRPSKC`) and some are printed with a retail suffix (`BAM010700000 (R)`). Prices are not read.
 */

/** The brief's article number pattern. A match outside a product row is skipped and reported. */
export const ARTICLE_NUMBER = /^[A-Z]{3}[0-9]{6}[0-9A-Z]{2,4}$/

/** A code in the article column: upper-case letters and digits, optionally followed by (R). */
const ARTICLE_CELL = /^([A-Z][A-Z0-9]{5,15})(?:\s*\(R\))?$/

// Column positions in PDF points, measured on the 2026-Q4 file. Picture captions sit left of 120.
const DESCRIPTION_MIN_X = 120
const ARTICLE_MIN_X = 255
const ARTICLE_MAX_X = 300
const HEADING_MAX_X = 200
// The section title under the page header sits at this height on every page, in mixed case at times.
const PAGE_TITLE_MIN_Y = 746
const PAGE_TITLE_MAX_Y = 760
const ROW_TOLERANCE = 2.5

const IGNORED_HEADINGS = new Set(['ZAR C', 'APPENDIX', 'CONDITIONS'])
const HEADING = /^[A-Z0-9][A-Z0-9 /&,:.()+-]*$/

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

function rowsOf(items: PdfTextItem[]): PdfTextItem[][] {
  const sorted = items.filter((i) => i.text.trim() !== '').sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
  const rows: PdfTextItem[][] = []
  let row: PdfTextItem[] = []
  let anchor: PdfTextItem | null = null
  for (const item of sorted) {
    if (anchor && (item.page !== anchor.page || anchor.y - item.y > ROW_TOLERANCE)) {
      rows.push(row.sort((a, b) => a.x - b.x))
      row = []
      anchor = null
    }
    anchor ??= item
    row.push(item)
  }
  if (row.length) rows.push(row.sort((a, b) => a.x - b.x))
  return rows
}

function isHeading(row: PdfTextItem[]): string | null {
  const inColumn = row.filter((i) => i.x >= DESCRIPTION_MIN_X)
  const only = inColumn[0]
  if (inColumn.length !== 1 || !only || only.x > HEADING_MAX_X) return null
  const text = clean(only.text).replace(/,\s*continued$/i, '')
  if (IGNORED_HEADINGS.has(text)) return null
  const pageTitle = only.y >= PAGE_TITLE_MIN_Y && only.y <= PAGE_TITLE_MAX_Y && /[A-Za-z]{3}/.test(text)
  if (!pageTitle && (!HEADING.test(text) || !/[A-Z]{4}/.test(text))) return null
  return text.toUpperCase()
}

/** Finds the edition, e.g. 2026-Q4, in the page headers or else in the file name. */
export function findEdition(texts: string[], fileName = ''): string | null {
  for (const t of texts) {
    const m = /^(\d{4})-Q([1-4])$/.exec(clean(t))
    if (m) return `${m[1]}-Q${m[2]}`
  }
  const m = /(20\d{2})[-_ ]?Q([1-4])/i.exec(fileName)
  return m ? `${m[1]}-Q${m[2]}` : null
}

export function parsePricelistPdf(text: PdfText, fileName = ''): PricelistParse {
  const found: PricelistProduct[] = []
  const skipped: PricelistSkipped[] = []
  const used = new Set<PdfTextItem>()
  let section: string | null = null

  for (const row of rowsOf(text.items)) {
    const article = row.find((i) => i.x >= ARTICLE_MIN_X && i.x <= ARTICLE_MAX_X && ARTICLE_CELL.test(clean(i.text)))
    if (!article) {
      section = isHeading(row) ?? section
      continue
    }
    used.add(article)
    const reference = ARTICLE_CELL.exec(clean(article.text))?.[1] ?? clean(article.text)
    const description = clean(
      row
        .filter((i) => i.x >= DESCRIPTION_MIN_X && i.x < article.x - 1)
        .map((i) => i.text)
        .join(' ')
    )
    if (!description) {
      skipped.push({ code: reference, at: article.page, reason: 'No description on the row.' })
      continue
    }
    found.push({ reference, description, section, at: article.page })
  }

  for (const item of text.items) {
    const code = clean(item.text)
    if (!used.has(item) && ARTICLE_NUMBER.test(code)) {
      skipped.push({ code, at: item.page, reason: 'Not in a product row. This is the catalogue code, not a product.' })
    }
  }

  return {
    format: 'pdf',
    edition: findEdition(
      text.items.map((i) => i.text),
      fileName
    ),
    pages: text.pages,
    ...mergeRepeats(found, skipped)
  }
}

/**
 * Some products are listed under more than one heading. The first listing wins; the others are counted
 * as merged and their headings kept for the report.
 */
export function mergeRepeats(
  found: PricelistProduct[],
  skipped: PricelistSkipped[]
): Pick<PricelistParse, 'rowsRead' | 'merged' | 'skipped' | 'products'> {
  const byReference = new Map<string, PricelistProduct>()
  const repeats = new Map<string, PricelistMerged>()
  for (const p of found) {
    const first = byReference.get(p.reference)
    if (!first) {
      byReference.set(p.reference, p)
      continue
    }
    const merged = repeats.get(p.reference) ?? {
      reference: p.reference,
      description: first.description,
      count: 1,
      sections: [first.section ?? 'No heading']
    }
    merged.count += 1
    const heading = p.section ?? 'No heading'
    if (!merged.sections.includes(heading)) merged.sections.push(heading)
    repeats.set(p.reference, merged)
  }
  return {
    rowsRead: found.length + skipped.length,
    merged: [...repeats.values()],
    skipped,
    products: [...byReference.values()]
  }
}
