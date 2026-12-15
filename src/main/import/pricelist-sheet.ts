import { strFromU8, unzipSync } from 'fflate'
import type { PricelistParse, PricelistProduct, PricelistSkipped } from '@shared/imports'
import { findEdition, mergeRepeats } from './pricelist-pdf'

/**
 * Reads a price list supplied as a spreadsheet: columns reference, description and section, in any
 * order, with a header row. A price column may be present and is ignored.
 */

export class SheetReadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SheetReadError'
  }
}

const REFERENCE = /^([A-Z][A-Z0-9]{5,15})(?:\s*\(R\))?$/
const MAX_UNZIPPED_BYTES = 50 * 1024 * 1024

const HEADERS: Record<'reference' | 'description' | 'section', string[]> = {
  reference: ['reference', 'article number', 'article', 'ref', 'code'],
  description: ['description', 'product', 'name'],
  section: ['section', 'category', 'group']
}

function columnsOf(header: string[]): { reference: number; description: number; section: number } | null {
  const find = (names: string[]) => header.findIndex((h) => names.includes(h.trim().toLowerCase()))
  const reference = find(HEADERS.reference)
  const description = find(HEADERS.description)
  if (reference < 0 || description < 0) return null
  return { reference, description, section: find(HEADERS.section) }
}

/** Turns rows (first row with a reference and description column is the header) into a parse result. */
export function parsePricelistRows(rows: string[][], format: 'xlsx' | 'csv', fileName = ''): PricelistParse {
  const headerIndex = rows.findIndex((r) => columnsOf(r) !== null)
  if (headerIndex < 0) {
    throw new SheetReadError(
      'No header row found. The sheet needs columns named reference and description, and optionally section.'
    )
  }
  const cols = columnsOf(rows[headerIndex] ?? [])!
  const found: PricelistProduct[] = []
  const skipped: PricelistSkipped[] = []
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i] ?? []
    const raw = (row[cols.reference] ?? '').trim().toUpperCase()
    const description = (row[cols.description] ?? '').replace(/\s+/g, ' ').trim()
    if (!raw && !description) continue
    const at = i + 1
    const reference = REFERENCE.exec(raw)?.[1]
    if (!reference) {
      skipped.push({ code: raw || '(blank)', at, reason: 'Not an article number.' })
      continue
    }
    if (!description) {
      skipped.push({ code: reference, at, reason: 'No description.' })
      continue
    }
    const section = cols.section >= 0 ? (row[cols.section] ?? '').trim().toUpperCase() || null : null
    found.push({ reference, description, section, at })
  }
  return { format, edition: findEdition([], fileName), pages: 0, ...mergeRepeats(found, skipped) }
}

/** RFC 4180 CSV, comma or semicolon separated, UTF-8 with or without a byte order mark. */
export function readCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '')
  const firstLine = body.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') {
        quoted = false
      } else {
        field += c
      }
    } else if (c === '"') {
      quoted = true
    } else if (c === delimiter) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += c
    }
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

const decodeXml = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/** All text runs inside an element, e.g. a shared string with rich text. */
const textOf = (xml: string) =>
  [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1] ?? '')).join('')

function columnIndex(cellRef: string): number {
  const letters = /^[A-Z]+/.exec(cellRef)?.[0] ?? 'A'
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Reads the first worksheet of an .xlsx file as rows of text. */
export function readXlsx(bytes: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>
  let total = 0
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize
        if (total > MAX_UNZIPPED_BYTES) throw new SheetReadError('This spreadsheet is too large to read.')
        return f.name.startsWith('xl/') && /\.(xml|rels)$/.test(f.name)
      }
    })
  } catch (error) {
    if (error instanceof SheetReadError) throw error
    throw new SheetReadError('This file could not be read as an .xlsx spreadsheet.')
  }
  const text = (name: string) => {
    const file = files[name]
    return file ? strFromU8(file) : null
  }

  const workbook = text('xl/workbook.xml')
  const rels = text('xl/_rels/workbook.xml.rels')
  if (!workbook || !rels) throw new SheetReadError('This file could not be read as an .xlsx spreadsheet.')
  const firstSheetRel = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(workbook)?.[1]
  const target = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)]
    .map((m) => m[1] ?? '')
    .find((attrs) => attrs.includes(`Id="${firstSheetRel}"`))
    ?.match(/Target="([^"]+)"/)?.[1]
  const sheetPath = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml'
  const sheet = text(sheetPath)
  if (!sheet) throw new SheetReadError('The first sheet of this workbook is empty or missing.')

  const shared = [...(text('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    textOf(m[1] ?? '')
  )

  const rows: string[][] = []
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = []
    for (const cell of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1] ?? ''
      const inner = cell[2] ?? ''
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1]
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1]
      const value = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
      let out = ''
      if (type === 's' && value !== undefined) out = shared[Number(value)] ?? ''
      else if (type === 'inlineStr') out = textOf(inner)
      else if (value !== undefined) out = decodeXml(value)
      row[ref ? columnIndex(ref) : row.length] = out
    }
    rows.push(Array.from(row, (v) => v ?? ''))
  }
  return rows
}
