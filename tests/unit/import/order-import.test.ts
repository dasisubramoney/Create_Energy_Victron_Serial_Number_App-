import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { OrderImportSave } from '../../../src/shared/schemas/imports'
import type { ParsedOrder } from '../../../src/shared/imports'
import { parseOrderLines, sastToUtcIso } from '../../../src/main/import/order-pdf'
import { readPdfText, toLines } from '../../../src/main/import/pdf-text'
import { previewOrderImport, saveOrderImport } from '../../../src/main/data/order-import'
import { applyPricelistImport } from '../../../src/main/data/pricelist'
import { getOrderDetail } from '../../../src/main/data/queries'
import { testContext } from '../data/helpers'

// An anonymised copy of a PrestaShop 8 order page printed to PDF, as text lines, with the same structure
// as the real sample. Names, contact details, account figures, order numbers and the admin link are made up.
const FIXTURE = readFileSync('tests/fixtures/prestashop-order-anonymised.txt', 'utf8').split('\n')
const TOKEN = '01938a6e-0000-7000-8000-0000000000bb'
const FILE = { name: 'Order #9001 TESTREFAB.pdf', sha256: 'd'.repeat(64) }

describe('PrestaShop order PDF reader', () => {
  const order = parseOrderLines(FIXTURE)

  it('reads the order number, reference, date and documents', () => {
    expect(order).toMatchObject({
      psOrderId: '9001',
      psReference: 'TESTREFAB',
      orderDate: '2026-12-07T06:52:26.000Z',
      invoiceNo: 'TAXINVOICE000123',
      deliverySlipNo: 'DEL000456',
      expectedLines: 20,
      warnings: []
    })
  })

  it('reads company, VAT number and contact name from the invoice address', () => {
    expect(order).toMatchObject({
      company: 'Example Solar (Pty) Ltd',
      vatNumber: '4000000001',
      contactName: 'Pieter Example'
    })
  })

  it('never reads email, phone, street address, account figures or the admin link', () => {
    const json = JSON.stringify(order)
    for (const text of [
      'orders@example.co.za',
      '0110000000',
      '1 Test Street',
      'Testtown',
      'R100,000.00',
      'REDACTED',
      'shop.example',
      '0000000000000'
    ]) {
      expect(json).not.toContain(text)
    }
  })

  it('keeps the private note without icon glyphs or the browser footer', () => {
    expect(order.privateNote).toBe('TESTREFAB we owe:\n2x Smartsolar MPPT 150/70- Tr')
  })

  it('reads all 20 lines with name, reference, supplier reference and quantity, and no prices', () => {
    expect(order.lines).toHaveLength(20)
    expect(order.lines[0]).toEqual({
      description: 'Victron VE.Direct to USB interface',
      reference: 'ASS030530010',
      supplierReference: 'ASS030530010',
      quantity: 10
    })
    expect(order.lines.map((l) => l.quantity)).toEqual([
      10, 10, 10, 3, 3, 5, 20, 10, 20, 10, 5, 1, 1, 10, 6, 6, 6, 20, 20, 10
    ])
    expect(JSON.stringify(order.lines)).not.toMatch(/R\d/)
  })

  it('joins a product name that wraps over two lines', () => {
    expect(order.lines.find((l) => l.reference === 'BPC123048002')?.description).toBe(
      'Victron Blue Smart IP22 Charger 12/30(3) 230V CEE 7/7 12V 30A Charger with 3 Outputs (10A per output, common ground)'
    )
    expect(order.lines.find((l) => l.reference === 'SCC110020160R')?.description).toBe(
      'Victron SmartSolar MPPT 100/20 (up to 48V) Retail Solar Charge Controller 12V/24V/48V'
    )
  })

  it('reads a line without a supplier reference, where the amounts share the reference line', () => {
    expect(order.lines.find((l) => l.reference === 'ORI121236140')).toEqual({
      description: 'Victron Orion-TR-SMART Non Isolated DC to DC Battery Charger 12/12-30A',
      reference: 'ORI121236140',
      supplierReference: null,
      quantity: 10
    })
  })

  it('reads a negative available count without mistaking it for the quantity', () => {
    expect(order.lines.find((l) => l.reference === 'BPC123048002')?.quantity).toBe(1)
  })

  it('keeps the supplier reference as PrestaShop has it', () => {
    expect(order.lines.find((l) => l.reference === 'PIN121371110')?.supplierReference).toBe('PIN121371100')
  })

  it('warns when lines are missing or a quantity cannot be read', () => {
    const cut = FIXTURE.filter((l) => !/^R1,079\.68 /.test(l))
    const partial = parseOrderLines(cut)
    expect(partial.lines.find((l) => l.reference === 'PIN121251110')?.quantity).toBeNull()
    expect(partial.warnings).toContain('No quantity found for PIN121251110. Enter it before saving.')
    expect(parseOrderLines(['Order #1 ABC', 'Products (2)']).warnings).toEqual(
      expect.arrayContaining([
        'No product lines were found.',
        'The PDF says 2 products but 0 were read. Check the lines below.'
      ])
    )
  })

  it('converts the shop time in South Africa to UTC', () => {
    expect(sastToUtcIso('01', '01', '2027', '01', '30', '00')).toBe('2026-12-31T23:30:00.000Z')
  })
})

function saveInput(order: ParsedOrder): OrderImportSave {
  return {
    token: TOKEN,
    header: {
      psOrderId: order.psOrderId,
      psReference: order.psReference,
      invoiceNo: order.invoiceNo,
      deliverySlipNo: order.deliverySlipNo,
      orderDate: order.orderDate,
      psPrivateNote: order.privateNote
    },
    customer: { company: order.company!, vatNumber: order.vatNumber, contactPerson: order.contactName },
    lines: order.lines.map((l) => ({
      reference: l.reference,
      description: l.description,
      psSupplierReference: l.supplierReference,
      qtyOrdered: l.quantity!
    }))
  }
}

describe('PrestaShop order import', () => {
  const order = parseOrderLines(FIXTURE)

  it('previews how each line matches the product list, and flags differences', () => {
    const ctx = testContext()
    applyPricelistImport(
      ctx,
      {
        format: 'pdf',
        edition: '2026-Q4',
        pages: 1,
        rowsRead: 2,
        merged: [],
        skipped: [],
        products: [
          { reference: 'SCC110020160R', description: 'SmartSolar MPPT 100/20 (up to 48V)', section: null, at: 1 },
          { reference: 'PIN121371110', description: 'Inverter 12/375 VE.Direct IEC', section: null, at: 1 }
        ]
      },
      { name: 'list.pdf', sha256: 'e'.repeat(64) },
      { token: TOKEN, missing: {}, mappings: {} }
    )
    const preview = previewOrderImport(ctx, order, FILE, TOKEN)
    expect(preview.existingOrder).toBeNull()
    expect(preview.customer).toBeNull()
    const byRef = new Map(preview.lines.map((l) => [l.reference, l]))
    expect(byRef.get('SCC110020160R')?.match).toMatchObject({ kind: 'listed', requiresSerial: true })
    expect(byRef.get('ASS030530010')?.match).toEqual({ kind: 'new', requiresSerial: false })
    expect(byRef.get('PIN121371110')).toMatchObject({ supplierDiffers: true, match: { kind: 'listed' } })
    expect(byRef.get('ORI121236140')?.supplierDiffers).toBe(false)
  })

  it('saves the order with its customer, keeps only the file hash, and creates unlisted products', () => {
    const ctx = testContext()
    const saved = saveOrderImport(ctx, FILE, saveInput(order))
    expect(saved).toMatchObject({ label: 'order 9001', linesAdded: 20, created: true })
    const detail = getOrderDetail(ctx, saved.orderId)!
    expect(detail.order).toMatchObject({
      source: 'pdf-import',
      customerCompany: 'Example Solar (Pty) Ltd',
      status: 'Open'
    })
    expect(detail.customer).toMatchObject({
      vatNumber: '4000000001',
      contactPerson: 'Pieter Example',
      email: null,
      phone: null
    })
    expect(detail.lines.every((l) => l.unmatchedReference)).toBe(true)
    const row = ctx.db.prepare('SELECT source_file_sha256 AS sha FROM orders WHERE id = ?').get(saved.orderId)
    expect(row).toEqual({ sha: 'd'.repeat(64) })
  })

  it('reuses the customer on the next order from the same company', () => {
    const ctx = testContext()
    const first = saveOrderImport(ctx, FILE, saveInput(order))
    const again = previewOrderImport(ctx, { ...order, psOrderId: '9002' }, FILE, TOKEN)
    expect(again.customer?.id).toBe(getOrderDetail(ctx, first.orderId)!.customer!.id)
  })

  it('opens an order already in the app and adds only new lines, never duplicates', () => {
    const ctx = testContext()
    const short = { ...order, lines: order.lines.slice(0, 5) }
    const first = saveOrderImport(ctx, FILE, saveInput(short))
    const preview = previewOrderImport(ctx, order, FILE, TOKEN)
    expect(preview.existingOrder).toEqual({ id: first.orderId, label: 'order 9001' })
    expect(preview.lines.filter((l) => l.existing !== null)).toHaveLength(5)
    expect(preview.lines[0]?.existing).toEqual({ quantity: 10 })

    const again = saveOrderImport(ctx, FILE, saveInput(order))
    expect(again).toMatchObject({ orderId: first.orderId, linesAdded: 15, created: false })
    expect(getOrderDetail(ctx, first.orderId)!.lines).toHaveLength(20)
    expect(saveOrderImport(ctx, FILE, saveInput(order)).linesAdded).toBe(0)
  })
})

// The real sample holds personal information and is not in the repository. When it is present locally,
// check that the reader gives the same structure; no personal details are asserted here.
describe.skipIf(!existsSync('brief/sample-order-7561.pdf'))('the real sample order PDF', () => {
  // About 350 ms on its own. When the full suite runs, the 200,000-serial search test seeds its database at
  // the same moment and can push one reading past 2 s, so a timing miss gets two more tries.
  it('reads 20 lines in under 2 seconds', { retry: 2 }, async () => {
    const started = performance.now()
    const order = parseOrderLines(toLines(await readPdfText(readFileSync('brief/sample-order-7561.pdf'))))
    const ms = performance.now() - started
    process.stdout.write(`timing: order PDF read ${Math.round(ms)} ms\n`)
    expect(ms).toBeLessThan(2000)
    expect(order.psOrderId).toBe('7561')
    expect(order.lines).toHaveLength(20)
    expect(order.lines.every((l) => l.quantity !== null)).toBe(true)
    expect(order.warnings).toEqual([])
    expect(order.company).not.toBeNull()
  })
})
