import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { PricelistParse, PricelistProduct } from '../../../src/shared/imports'
import { DomainError, type DataContext } from '../../../src/main/data/context'
import { createOrder } from '../../../src/main/data/orders'
import { applyPricelistImport, listPricelistImports, planPricelistImport } from '../../../src/main/data/pricelist'
import {
  createProduct,
  getProductByReference,
  isKnownReference,
  setRequiresSerial
} from '../../../src/main/data/products'
import { getOrderDetail } from '../../../src/main/data/queries'
import { startBatch } from '../../../src/main/data/batches'
import { recordScan } from '../../../src/main/data/scans'
import { readPdfText } from '../../../src/main/import/pdf-text'
import { parsePricelistPdf } from '../../../src/main/import/pricelist-pdf'
import { line, sampleOrder, testContext } from './helpers'

const TOKEN = '01938a6e-0000-7000-8000-0000000000aa'
const FILE = { name: 'Pricelist_Victron_SAR_2026-Q4_Web.pdf', sha256: 'a'.repeat(64) }
const RULES = { stripPrefix: '', stripSuffix: '' }

const p = (reference: string, description: string, section: string | null = 'SECTION'): PricelistProduct => ({
  reference,
  description,
  section,
  at: 1
})

function list(products: PricelistProduct[], edition = '2026-Q4'): PricelistParse {
  return { format: 'pdf', edition, pages: 1, rowsRead: products.length, merged: [], skipped: [], products }
}

const apply = (
  ctx: DataContext,
  parse: PricelistParse,
  extra: Partial<Parameters<typeof applyPricelistImport>[3]> = {}
) => applyPricelistImport(ctx, parse, FILE, { token: TOKEN, missing: {}, mappings: {}, ...extra })

describe('price list dry run', () => {
  it('reports new products with serial tracking off for ASS accessories, and writes nothing', () => {
    const ctx = testContext()
    const report = planPricelistImport(
      ctx,
      list([p('SCC110020160R', 'SmartSolar MPPT 100/20'), p('ASS030530230', 'VE.Direct Cable 3m')]),
      FILE,
      TOKEN
    )
    expect(report.added).toEqual([
      { reference: 'SCC110020160R', description: 'SmartSolar MPPT 100/20', section: 'SECTION', requiresSerial: true },
      { reference: 'ASS030530230', description: 'VE.Direct Cable 3m', section: 'SECTION', requiresSerial: false }
    ])
    expect(report.startingAss).toBe(1)
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM products').get()).toEqual({ n: 0 })
  })

  it('reports description and section changes, missing products, and unchanged ones', () => {
    const ctx = testContext()
    apply(
      ctx,
      list([
        p('SCC110020160R', 'SmartSolar MPPT 100/20'),
        p('PIN121801210', 'Inverter 12/800'),
        p('BPP900450100', 'Cerbo GX')
      ])
    )
    const report = planPricelistImport(
      ctx,
      list([p('SCC110020160R', 'SmartSolar MPPT 100/20 (up to 48V)'), p('PIN121801210', 'Inverter 12/800')], '2027-Q1'),
      { name: 'next.pdf', sha256: 'b'.repeat(64) },
      TOKEN
    )
    expect(report.changed).toEqual([
      {
        reference: 'SCC110020160R',
        before: { description: 'SmartSolar MPPT 100/20', section: 'SECTION' },
        after: { description: 'SmartSolar MPPT 100/20 (up to 48V)', section: 'SECTION' }
      }
    ])
    expect(report.unchanged).toBe(1)
    expect(report.missing).toEqual([
      { reference: 'BPP900450100', description: 'Cerbo GX', section: 'SECTION', orderLines: 0 }
    ])
    expect(report.previousEdition).toBe('2026-Q4')
    expect(report.alreadyApplied).toBeNull()
  })

  it('says when the same file was applied before', () => {
    const ctx = testContext()
    apply(ctx, list([p('SCC110020160R', 'SmartSolar MPPT 100/20')]))
    const report = planPricelistImport(ctx, list([p('SCC110020160R', 'SmartSolar MPPT 100/20')]), FILE, TOKEN)
    expect(report.alreadyApplied?.appliedBy).toBe('Stores')
  })

  it('lists order references that are not in the list, with likely matches', () => {
    const ctx = testContext()
    createOrder(
      ctx,
      sampleOrder('7001', [
        line('PIN121251110', 'Phoenix Inverter 12/250 230V VE.Direct IEC', 6),
        {
          ...line('PIN121371110', 'Phoenix Inverter 12/375 230V VE.Direct IEC', 6),
          psSupplierReference: 'PIN121371100'
        }
      ])
    )
    const report = planPricelistImport(
      ctx,
      list([
        p('PIN121251100', 'Inverter 12/250 VE.Direct IEC'),
        p('PIN121251210', 'Inverter 12/250 VE.Direct Schuko*'),
        p('PIN121371110', 'Inverter 12/375 VE.Direct IEC'),
        p('PIN121371100', 'Inverter 12/375 VE.Direct Schuko old')
      ]),
      FILE,
      TOKEN
    )
    expect(report.nowListed).toEqual([
      { reference: 'PIN121371110', description: 'Inverter 12/375 VE.Direct IEC', source: 'order-import' }
    ])
    expect(report.unmatched).toHaveLength(1)
    expect(report.unmatched[0]).toMatchObject({ reference: 'PIN121251110', orderLines: 1, hasSerials: false })
    expect(report.unmatched[0]!.suggestions.map((s) => [s.reference, s.why])).toEqual([
      ['PIN121251100', 'Differs by 1 character'],
      ['PIN121251210', 'Differs by 1 character'],
      ['PIN121371110', 'Differs by 2 characters']
    ])
  })

  it('suggests the PrestaShop supplier reference first', () => {
    const ctx = testContext()
    createOrder(
      ctx,
      sampleOrder('7002', [{ ...line('XYZ000000001', 'Odd item', 1), psSupplierReference: 'PIN121371100' }])
    )
    const report = planPricelistImport(ctx, list([p('PIN121371100', 'Inverter 12/375 VE.Direct')]), FILE, TOKEN)
    expect(report.unmatched[0]!.suggestions[0]).toMatchObject({
      reference: 'PIN121371100',
      why: 'Supplier reference on the PrestaShop order'
    })
  })
})

describe('price list apply', () => {
  it('needs the user name from Settings', () => {
    const ctx = testContext('')
    expect(() => apply(ctx, list([p('SCC110020160R', 'MPPT')]))).toThrow(/Set your name in Settings/)
  })

  it('refuses a file with no products', () => {
    const ctx = testContext()
    expect(() => apply(ctx, list([]))).toThrow(/No products were found/)
  })

  it('adds and updates products, stores the edition and keeps the report', () => {
    const ctx = testContext()
    const first = apply(ctx, list([p('SCC110020160R', 'MPPT 100/20'), p('ASS030530230', 'Cable')]))
    expect(first).toMatchObject({ edition: '2026-Q4', added: 2, changed: 0, deactivated: 0, mapped: 0 })
    const second = applyPricelistImport(
      ctx,
      list(
        [p('SCC110020160R', 'MPPT 100/20 (up to 48V)', 'SOLAR CHARGE CONTROLLERS'), p('ASS030530230', 'Cable')],
        '2027-Q1'
      ),
      { name: 'q1.pdf', sha256: 'c'.repeat(64) },
      { token: TOKEN, missing: {}, mappings: {} }
    )
    expect(second.changed).toBe(1)
    expect(getProductByReference(ctx, 'SCC110020160R')).toMatchObject({
      description: 'MPPT 100/20 (up to 48V)',
      section: 'SOLAR CHARGE CONTROLLERS',
      pricelistEdition: '2027-Q1',
      source: 'pricelist'
    })
    const history = listPricelistImports(ctx)
    expect(history.map((h) => h.edition)).toEqual(['2027-Q1', '2026-Q4'])
    expect(history[0]).toMatchObject({ fileName: 'q1.pdf', appliedBy: 'Stores', changed: 1 })
  })

  it('never changes a serial-tracked choice made in the app', () => {
    const ctx = testContext()
    apply(ctx, list([p('ASS030530010', 'VE.Direct to USB interface')]))
    const product = getProductByReference(ctx, 'ASS030530010')!
    setRequiresSerial(ctx, product.id, true)
    apply(ctx, list([p('ASS030530010', 'VE.Direct to USB interface, new name')]))
    expect(getProductByReference(ctx, 'ASS030530010')).toMatchObject({
      requiresSerial: true,
      description: 'VE.Direct to USB interface, new name'
    })
  })

  it('marks a missing product inactive only when asked, and never deletes it', () => {
    const ctx = testContext()
    apply(ctx, list([p('BPP900450100', 'Cerbo GX'), p('BPP900455070', 'GX Touch 70'), p('SCC110020160R', 'MPPT')]))
    const result = apply(ctx, list([p('SCC110020160R', 'MPPT')]), {
      missing: { BPP900450100: 'inactive', BPP900455070: 'keep' }
    })
    expect(result.deactivated).toBe(1)
    expect(getProductByReference(ctx, 'BPP900450100')?.active).toBe(false)
    expect(getProductByReference(ctx, 'BPP900455070')?.active).toBe(true)

    const back = planPricelistImport(
      ctx,
      list([p('BPP900450100', 'Cerbo GX'), p('SCC110020160R', 'MPPT')]),
      FILE,
      TOKEN
    )
    expect(back.reactivated).toEqual([{ reference: 'BPP900450100', description: 'Cerbo GX' }])
    apply(ctx, list([p('BPP900450100', 'Cerbo GX'), p('SCC110020160R', 'MPPT')]))
    expect(getProductByReference(ctx, 'BPP900450100')?.active).toBe(true)
  })

  it('turns a product added from an order into a price list product when the list has it', () => {
    const ctx = testContext()
    createOrder(ctx, sampleOrder('7003', [line('ORI121236140', 'Orion-Tr Smart 12/12-30A', 10)]))
    expect(getProductByReference(ctx, 'ORI121236140')?.source).toBe('order-import')
    apply(ctx, list([p('ORI121236140', 'Orion-Tr Smart 12/12-30A Non-isolated DC-DC ch.')]))
    expect(getProductByReference(ctx, 'ORI121236140')).toMatchObject({
      source: 'pricelist',
      description: 'Orion-Tr Smart 12/12-30A Non-isolated DC-DC ch.'
    })
  })

  it('maps an order reference to a list reference, for existing lines and future imports', () => {
    const ctx = testContext()
    const order = createOrder(ctx, sampleOrder('7004', [line('PIN121251110', 'Phoenix Inverter 12/250 IEC', 6)]))
    const { batch } = startBatch(ctx, order.order.id)
    recordScan(ctx, { batchId: batch.id, code: 'HQ2350ABCDE', method: 'scan' }, RULES)

    const result = apply(ctx, list([p('PIN121251100', 'Inverter 12/250 VE.Direct IEC')]), {
      mappings: { PIN121251110: 'PIN121251100' }
    })
    expect(result.mapped).toBe(1)

    const detail = getOrderDetail(ctx, order.order.id)!
    expect(detail.lines[0]).toMatchObject({
      reference: 'PIN121251100',
      psReference: 'PIN121251110',
      serialised: 1,
      unmatchedReference: false
    })
    expect(getProductByReference(ctx, 'PIN121251110')?.active).toBe(false)
    expect(isKnownReference(ctx, 'PIN121251110')).toBe(true)

    const next = createOrder(ctx, sampleOrder('7005', [line('PIN121251110', 'Phoenix Inverter 12/250 IEC', 2)]))
    expect(next.lines[0]).toMatchObject({ reference: 'PIN121251100', psReference: 'PIN121251110' })
  })

  it('refuses to map a line with serials to a quantity-only product', () => {
    const ctx = testContext()
    const order = createOrder(ctx, sampleOrder('7006', [line('XYZ000000001', 'Something serialised', 2)]))
    const { batch } = startBatch(ctx, order.order.id)
    recordScan(ctx, { batchId: batch.id, code: 'HQ2350ABCDF', method: 'scan' }, RULES)
    expect(() =>
      apply(ctx, list([p('ASS000000001', 'A cable')]), { mappings: { XYZ000000001: 'ASS000000001' } })
    ).toThrow(/already has serials captured/)
    expect(getProductByReference(ctx, 'ASS000000001')).toBeNull()
  })

  it('refuses mappings and decisions that do not fit the report', () => {
    const ctx = testContext()
    createProduct(ctx, { reference: 'MAN000000001', description: 'Added by hand' })
    expect(() =>
      apply(ctx, list([p('SCC110020160R', 'MPPT')]), { mappings: { MAN000000001: 'SCC110020160R' } })
    ).toThrow(DomainError)
    createOrder(ctx, sampleOrder('7007', [line('XYZ000000002', 'Unknown', 1)]))
    expect(() => apply(ctx, list([p('SCC110020160R', 'MPPT')]), { mappings: { XYZ000000002: 'NOTINLIST01' } })).toThrow(
      /not in this price list/
    )
    expect(() => apply(ctx, list([p('SCC110020160R', 'MPPT')]), { missing: { SCC110020160R: 'inactive' } })).toThrow(
      /not missing/
    )
  })
})

// The client's Victron price list is not in the public repository: this runs where it is present.
describe.skipIf(!existsSync('brief/Pricelist_Victron_SAR_2026-Q4_Web.pdf'))(
  'price list import of the real 2026-Q4 file',
  () => {
    it('parses, reports and applies in under 5 seconds', async () => {
      const ctx = testContext()
      createOrder(
        ctx,
        sampleOrder('7561', [
          line('PIN121251110', 'Phoenix Inverter 12/250 230V VE.Direct IEC', 6),
          {
            ...line('PIN121371110', 'Phoenix Inverter 12/375 230V VE.Direct IEC', 6),
            psSupplierReference: 'PIN121371100'
          },
          line('BPP900450100', 'Cerbo GX', 1)
        ])
      )
      const started = performance.now()
      const parse = parsePricelistPdf(await readPdfText(readFileSync('brief/Pricelist_Victron_SAR_2026-Q4_Web.pdf')))
      const report = planPricelistImport(ctx, parse, FILE, TOKEN)
      const result = applyPricelistImport(ctx, parse, FILE, { token: TOKEN, missing: {}, mappings: {} })
      const ms = performance.now() - started
      process.stdout.write(`timing: price list parse, dry run and apply ${Math.round(ms)} ms\n`)

      expect(report.added).toHaveLength(907)
      expect(report.nowListed.map((n) => n.reference)).toEqual(['PIN121371110'])
      expect(report.unmatched.map((u) => u.reference)).toEqual(['BPP900450100', 'PIN121251110'])
      expect(report.unmatched[1]!.suggestions[0]?.reference).toBe('PIN121251100')
      expect(result.added).toBe(907)
      expect(ctx.db.prepare("SELECT COUNT(*) AS n FROM products WHERE source = 'pricelist'").get()).toEqual({ n: 908 })
      expect(ms).toBeLessThan(5000)
    }, 30_000)
  }
)
