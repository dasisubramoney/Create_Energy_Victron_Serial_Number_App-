import { existsSync, readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PricelistParse } from '../../../src/shared/imports'
import { readPdfText } from '../../../src/main/import/pdf-text'
import { ARTICLE_NUMBER, parsePricelistPdf } from '../../../src/main/import/pricelist-pdf'
import { parsePricelistRows, readCsv, readXlsx, SheetReadError } from '../../../src/main/import/pricelist-sheet'

const FILE = 'brief/Pricelist_Victron_SAR_2026-Q4_Web.pdf'

// The client's Victron price list is not in the public repository: these tests run where it is present.
describe.skipIf(!existsSync(FILE))('Victron price list PDF, 2026-Q4', () => {
  let parse: PricelistParse
  let ms = 0

  beforeAll(async () => {
    const started = performance.now()
    parse = parsePricelistPdf(await readPdfText(readFileSync(FILE)), 'Pricelist_Victron_SAR_2026-Q4_Web.pdf')
    ms = performance.now() - started
  }, 30_000)

  it('reads the edition and page count', () => {
    expect(parse.edition).toBe('2026-Q4')
    expect(parse.pages).toBe(20)
  })

  // The brief expects 887 read and 874 unique, counting codes that match its article number pattern.
  // That pattern misses 34 priced products in the list, which the row-based reader includes:
  // 20 printed with a retail suffix, e.g. BAM010700000 (R), and 14 with other code shapes, e.g. SDTG2400301.
  it('matches the brief for codes in the article number pattern', () => {
    const inPattern = parse.products.filter((p) => ARTICLE_NUMBER.test(p.reference))
    const repeats = parse.merged.reduce((n, m) => n + m.count - 1, 0)
    expect(inPattern.length + repeats + parse.skipped.length - 20).toBe(887)
    expect(repeats).toBe(12)
    expect(parse.skipped.map((s) => s.code)).toEqual(['SAL062100SAR'])
    expect(inPattern.length - 20).toBe(874)
    expect(parse.products.filter((p) => p.reference.startsWith('ASS'))).toHaveLength(78)
  })

  it('reads every product row, including the codes outside the pattern', () => {
    expect(parse.rowsRead).toBe(921)
    expect(parse.products).toHaveLength(908)
    const outside = parse.products.filter((p) => !ARTICLE_NUMBER.test(p.reference)).map((p) => p.reference)
    expect(outside).toHaveLength(14)
    expect(outside).toEqual(expect.arrayContaining(['SDTG2400301', 'SDFI0000000', 'SDRPSKC']))
  })

  it('strips the retail suffix (R) from the article number', () => {
    const bmv = parse.products.find((p) => p.reference === 'BAM010700000')
    expect(bmv).toMatchObject({ description: 'Battery Monitor BMV-700', section: 'BATTERY MONITOR BMV' })
    expect(parse.products.some((p) => p.reference.includes('('))).toBe(false)
  })

  it('takes the description from the row and the section from the heading above it', () => {
    const byRef = new Map(parse.products.map((p) => [p.reference, p]))
    expect(byRef.get('SCC110020160R')).toMatchObject({
      description: 'SmartSolar MPPT 100/20 (up to 48V)',
      section: 'SOLAR CHARGE CONTROLLERS'
    })
    expect(byRef.get('PIN121801210')).toMatchObject({
      description: 'Inverter 12/800 VE.Direct Schuko*',
      section: 'INVERTERS'
    })
    expect(byRef.get('BPP900451100')).toMatchObject({ description: 'Cerbo GX MK2', section: 'GX PRODUCTS' })
    expect(byRef.get('SDFI0000000')?.description).toBe('Filax-2 230V/50Hz-240V/60Hz')
  })

  it('merges a product listed under several headings and keeps the first', () => {
    const dongle = parse.merged.find((m) => m.reference === 'ASS030537010')
    expect(dongle?.count).toBe(3)
    expect(dongle?.sections).toHaveLength(3)
    expect(parse.merged).toHaveLength(10)
  })

  it('confirms the known differences with PrestaShop references', () => {
    const refs = new Set(parse.products.map((p) => p.reference))
    expect(refs.has('PIN121251100')).toBe(true)
    expect(refs.has('PIN121251110')).toBe(false)
    expect(refs.has('PIN121371110')).toBe(true)
    expect(refs.has('PIN121501110')).toBe(true)
    expect(refs.has('BPP900450100')).toBe(false)
    for (const ref of ['BPP900451100', 'BPP900450110', 'BPP900451130', 'BPP900450130']) expect(refs.has(ref)).toBe(true)
  })

  it('reads no prices', () => {
    expect(JSON.stringify(parse)).not.toMatch(/ZAR \d/)
  })

  it('reads the 20-page file well inside the 5 second target', () => {
    expect(ms).toBeLessThan(5000)
  })
})

describe('price list spreadsheets', () => {
  it('reads CSV with quotes, a byte order mark and an ignored price column', () => {
    const rows = readCsv(
      '\uFEFFReference,Description,Section,Price\r\n' +
        'SCC110020160R,"SmartSolar MPPT 100/20 (up to 48V)",SOLAR CHARGE CONTROLLERS,"1,234"\r\n' +
        'bam010700000 (R),"Battery Monitor ""BMV-700""",Battery monitor BMV,999\r\n' +
        ',,,\r\n' +
        'not a code,Something,,\r\n'
    )
    const parse = parsePricelistRows(rows, 'csv', 'victron-2027-Q1.csv')
    expect(parse.edition).toBe('2027-Q1')
    expect(parse.products).toEqual([
      {
        reference: 'SCC110020160R',
        description: 'SmartSolar MPPT 100/20 (up to 48V)',
        section: 'SOLAR CHARGE CONTROLLERS',
        at: 2
      },
      { reference: 'BAM010700000', description: 'Battery Monitor "BMV-700"', section: 'BATTERY MONITOR BMV', at: 3 }
    ])
    expect(parse.skipped).toEqual([{ code: 'NOT A CODE', at: 5, reason: 'Not an article number.' }])
    expect(JSON.stringify(parse)).not.toContain('1,234')
  })

  it('reads semicolon CSV and merges repeated references', () => {
    const rows = readCsv(
      'Article number;Description\nASS030537010;VE.Bus Smart dongle\nASS030537010;VE.Bus Smart dongle\n'
    )
    const parse = parsePricelistRows(rows, 'csv')
    expect(parse.products).toHaveLength(1)
    expect(parse.merged[0]).toMatchObject({ reference: 'ASS030537010', count: 2 })
    expect(parse.rowsRead).toBe(2)
  })

  it('refuses a sheet without reference and description columns', () => {
    expect(() => parsePricelistRows([['Code A', 'Name B']], 'csv')).toThrow(SheetReadError)
  })

  it('reads the first sheet of an xlsx workbook, shared and inline strings', () => {
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8(
        '<workbook xmlns:r="r"><sheets><sheet name="List" sheetId="1" r:id="rId1"/></sheets></workbook>'
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
      ),
      'xl/sharedStrings.xml': strToU8(
        '<sst><si><t>reference</t></si><si><t>description</t></si><si><r><t>Smart</t></r><r><t>Solar &amp; more</t></r></si></sst>'
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData>' +
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>price</t></is></c></row>' +
          '<row r="2"><c r="A2" t="inlineStr"><is><t>SCC110020160R</t></is></c><c r="B2" t="s"><v>2</v></c><c r="C2"><v>1707</v></c></row>' +
          '<row r="3"><c r="B3" t="inlineStr"><is><t>No reference</t></is></c></row>' +
          '</sheetData></worksheet>'
      )
    })
    const rows = readXlsx(xlsx)
    expect(rows[1]).toEqual(['SCC110020160R', 'SmartSolar & more', '1707'])
    const parse = parsePricelistRows(rows, 'xlsx')
    expect(parse.products.map((p) => p.description)).toEqual(['SmartSolar & more'])
    expect(parse.skipped).toEqual([{ code: '(blank)', at: 3, reason: 'Not an article number.' }])
  })

  it('refuses a file that is not an xlsx workbook', () => {
    expect(() => readXlsx(strToU8('reference,description'))).toThrow(SheetReadError)
  })
})
