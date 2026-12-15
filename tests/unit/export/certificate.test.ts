import { unzipSync, strFromU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import type { CompanySettings } from '../../../src/shared/documents'
import { finishBatch, startBatch } from '../../../src/main/data/batches'
import { buildCertificate, buildSerialList, listExports, recordExport } from '../../../src/main/data/certificate'
import { createCustomer } from '../../../src/main/data/customers'
import { nextDocumentNumber } from '../../../src/main/data/documents'
import { cancelOrder, createOrder } from '../../../src/main/data/orders'
import { recordScan, undoLastScan, voidSerial } from '../../../src/main/data/scans'
import { countUnits } from '../../../src/main/data/counts'
import { certificateDocx } from '../../../src/main/export/docx'
import { certificateHtml, esc } from '../../../src/main/export/html'
import { exportFileName, fileNamePart } from '../../../src/main/export/naming'
import { toCsv, toXlsx } from '../../../src/main/export/sheet'
import { sampleOrder, testContext } from '../data/helpers'
import type { DataContext } from '../../../src/main/data/context'

const COMPANY: CompanySettings = {
  name: 'Create Energy',
  registrationNo: '',
  vatNumber: '',
  address: '',
  phone: '',
  email: '',
  website: 'createenergy.co.za',
  printContactName: false,
  exportFolder: ''
}
const RULES = { stripPrefix: '', stripSuffix: '' }

/**
 * Order 1001 for an invented customer: MPPT x3, charger x2, cable x4 (qty only). Two finished batches;
 * batch 2 counts 2 cables, which have no serial numbers.
 */
function twoBatchOrder(ctx: DataContext) {
  const customer = createCustomer(ctx, {
    company: 'Example Solar (Pty) Ltd',
    vatNumber: '4000000001',
    contactPerson: 'Pieter Example'
  })
  const detail = createOrder(ctx, {
    ...sampleOrder('1001'),
    header: { ...sampleOrder('1001').header, customerId: customer.id }
  })
  const [mppt, charger, cable] = detail.lines
  const scan = (batchId: string, code: string, lineId: string) =>
    recordScan(ctx, { batchId, code, lineId, method: 'scan' }, RULES)

  const b1 = startBatch(ctx, detail.order.id).batch
  scan(b1.id, 'HQ2449AB7KM', mppt!.lineId)
  scan(b1.id, 'HQ2449AB7KN', mppt!.lineId)
  scan(b1.id, 'HQ2449AB7KP', charger!.lineId)
  finishBatch(ctx, b1.id)

  const b2 = startBatch(ctx, detail.order.id, { stockRef: 'GRV-1182' }).batch
  scan(b2.id, 'HQ2450CD1EF', mppt!.lineId)
  const wrong = scan(b2.id, 'HQ2450CD1EG', charger!.lineId)
  countUnits(ctx, { batchId: b2.id, lineId: cable!.lineId, qty: 2 })
  finishBatch(ctx, b2.id)
  if (wrong.kind !== 'accepted') throw new Error('setup failed')
  voidSerial(ctx, { serialId: wrong.serialId, reason: 'Unit swapped at packing' })

  return { orderId: detail.order.id, b1: b1.id, b2: b2.id, mppt: mppt!.lineId, charger: charger!.lineId }
}

describe('certificate data', () => {
  it('lists live serials by line, both batches, and what is still to follow', () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const d = buildCertificate(ctx, { orderId: o.orderId, batchId: null }, COMPANY, 'SC-ST1-2026-0001')

    expect(d.scope).toEqual({ kind: 'order' })
    expect(d.batches.map((b) => [b.batchNumber, b.serials, b.counted, b.stockRef])).toEqual([
      [1, 3, 0, null],
      [2, 1, 2, 'GRV-1182']
    ])
    const [mppt, charger, cable] = d.lines
    expect(mppt!.serials).toEqual([
      { serial: 'HQ2449AB7KM', batchNumber: 1 },
      { serial: 'HQ2449AB7KN', batchNumber: 1 },
      { serial: 'HQ2450CD1EF', batchNumber: 2 }
    ])
    // The voided serial is not on the certificate.
    expect(charger!.serials.map((s) => s.serial)).toEqual(['HQ2449AB7KP'])
    expect(charger!.outstanding).toBe(1)
    expect(cable).toMatchObject({ requiresSerial: false, counted: 2, countedToDate: 2, outstanding: 2 })
    expect(d.outstanding).toEqual([
      { reference: 'BPC120535034R', description: 'Blue Smart IP65s Charger 12/5 Retail', outstanding: 1 },
      { reference: 'ASS030530230', description: 'VE.Direct Cable 3m', outstanding: 2 }
    ])
    expect(d.serialsListed).toBe(4)
    expect(d.unitsCounted).toBe(2)
    expect(d.issuedBy).toBe('Stores')
  })

  it('prints the contact name only when Settings say so', () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const scope = { orderId: o.orderId, batchId: null }
    expect(buildCertificate(ctx, scope, COMPANY, null).customer).toEqual({
      company: 'Example Solar (Pty) Ltd',
      vatNumber: '4000000001',
      contactPerson: null
    })
    expect(buildCertificate(ctx, scope, { ...COMPANY, printContactName: true }, null).customer?.contactPerson).toBe(
      'Pieter Example'
    )
  })

  it('lists one batch only, with order-wide progress', () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const d = buildCertificate(ctx, { orderId: o.orderId, batchId: o.b2 }, COMPANY, null)
    expect(d.scope).toEqual({ kind: 'batch', batchNumber: 2 })
    expect(d.lines[0]!.serials.map((s) => s.serial)).toEqual(['HQ2450CD1EF'])
    expect(d.lines[0]!.serialisedToDate).toBe(3)
    expect(d.serialsListed).toBe(1)
    expect(d.lines[2]).toMatchObject({ counted: 2, countedToDate: 2 })
    const first = buildCertificate(ctx, { orderId: o.orderId, batchId: o.b1 }, COMPANY, null)
    expect(first.lines[2]).toMatchObject({ counted: 0, countedToDate: 2 })
    expect(first.unitsCounted).toBe(0)
  })

  it('exports a batch that holds only counted units', () => {
    const ctx = testContext()
    const detail = createOrder(ctx, sampleOrder('1003'))
    const batch = startBatch(ctx, detail.order.id).batch
    countUnits(ctx, { batchId: batch.id, lineId: detail.lines[0]!.lineId, qty: 1 })
    finishBatch(ctx, batch.id)
    const d = buildCertificate(ctx, { orderId: detail.order.id, batchId: batch.id }, COMPANY, null)
    expect(d.lines[0]).toMatchObject({ serials: [], counted: 1 })
    const html = certificateHtml(d)
    expect(html).toContain('Plus 1 unit without serial numbers in this document.')
    expect(html).toContain('0 serial numbers and 1 unit without serial numbers listed.')
  })

  it('refuses while a batch is open, for a cancelled order, and with nothing captured', () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const open = startBatch(ctx, o.orderId).batch
    expect(() => buildCertificate(ctx, { orderId: o.orderId, batchId: null }, COMPANY, null)).toThrow(
      'Batch 3 is still open. Finish it with F10 before exporting the full order.'
    )
    expect(() => buildCertificate(ctx, { orderId: o.orderId, batchId: open.id }, COMPANY, null)).toThrow(/still open/)

    const empty = createOrder(ctx, sampleOrder('1002'))
    expect(() => buildCertificate(ctx, { orderId: empty.order.id, batchId: null }, COMPANY, null)).toThrow(
      'Nothing has been captured on this order yet.'
    )
    cancelOrder(ctx, empty.order.id)
    expect(() => buildCertificate(ctx, { orderId: empty.order.id, batchId: null }, COMPANY, null)).toThrow(/cancelled/)
  })
})

describe('recording an export', () => {
  it('locks the batches a certificate covers and numbers certificates in sequence', () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    expect(nextDocumentNumber(ctx, 'ST1')).toBe('SC-ST1-2026-0001')

    const first = recordExport(ctx, { orderId: o.orderId, batchId: o.b1 }, 'pdf', 'SC-ST1-2026-0001', 'C:\\x\\a.pdf')
    expect(first.lockedBatches).toEqual([1])
    expect(nextDocumentNumber(ctx, 'ST1')).toBe('SC-ST1-2026-0002')
    expect(() => undoLastScan(ctx, o.b1)).toThrow(/locked/)

    const full = recordExport(ctx, { orderId: o.orderId, batchId: null }, 'docx', 'SC-ST1-2026-0002', 'C:\\x\\b.docx')
    expect(full.lockedBatches).toEqual([2])
    expect(full.record).toMatchObject({ docType: 'certificate', format: 'docx', batchNumber: null, fileName: 'b.docx' })
    expect(listExports(ctx, o.orderId).map((r) => r.docNumber)).toEqual(['SC-ST1-2026-0002', 'SC-ST1-2026-0001'])
  })

  it('does not lock or number a serial list', () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const r = recordExport(ctx, { orderId: o.orderId, batchId: null }, 'csv', '', 'C:\\x\\c.csv')
    expect(r.lockedBatches).toEqual([])
    expect(r.record.docType).toBe('serial-list')
    expect(undoLastScan(ctx, o.b2)).toMatchObject({ kind: 'count', record: { qty: 2 } })
    expect(nextDocumentNumber(ctx, 'ST1')).toBe('SC-ST1-2026-0001')
  })
})

describe('file names', () => {
  it('follows <OrderID>_<Customer>_serials_<YYYY-MM-DD>', () => {
    const order = { psOrderId: '7561', psReference: 'TESTREFAB' }
    expect(exportFileName(order, 'Example Solar (Pty) Ltd', null, '2026-12-14T10:00:00Z', 'pdf')).toBe(
      '7561_Example-Solar-Pty-Ltd_serials_2026-12-14.pdf'
    )
    expect(exportFileName(order, null, 2, '2026-12-14T23:30:00Z', 'xlsx')).toBe('7561_serials_batch2_2026-12-15.xlsx')
    expect(
      exportFileName({ psOrderId: null, psReference: null }, 'A/B: C*D?', null, '2026-12-14T10:00:00Z', 'csv')
    ).toBe('manual-order_AB-CD_serials_2026-12-14.csv')
  })

  it('strips characters Windows does not allow', () => {
    expect(fileNamePart('Énergie <Solaire> | "SA"')).toBe('Energie-Solaire-SA')
    expect(fileNamePart('...')).toBe('')
  })
})

describe('serial lists', () => {
  it('writes every serial, voided ones marked, as CSV with a byte order mark', () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const sheet = buildSerialList(ctx, { orderId: o.orderId, batchId: null })
    expect(sheet.rows).toHaveLength(6)
    const voided = sheet.rows.find((r) => r[10] === 'HQ2450CD1EG')!
    expect(voided[11]).toBe('1')
    expect(voided[14]).toMatch(/^Voided /)
    expect(voided[15]).toBe('Unit swapped at packing')
    const counted = sheet.rows.find((r) => r[10] === 'No serial number')!
    expect([counted[4], counted[8], counted[11], counted[13], counted[14]]).toEqual([
      '2',
      'ASS030530230',
      '2',
      'count',
      'Live'
    ])

    const csv = toCsv(sheet).toString('utf8')
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv).toContain(',Example Solar (Pty) Ltd,')
    expect(csv.split('\r\n')[0]).toContain('Order ID,Order reference,Invoice,Customer,Batch')
  })

  it('quotes commas and stops formulas', () => {
    const csv = toCsv({ name: 'x', headers: ['a', 'b'], rows: [['=SUM(A1)', 'one, two']], widths: [1, 1] }).toString(
      'utf8'
    )
    expect(csv).toContain(`'=SUM(A1),"one, two"`)
  })

  it('writes an Excel workbook with the header frozen', () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const files = unzipSync(new Uint8Array(toXlsx(buildSerialList(ctx, { orderId: o.orderId, batchId: o.b1 }))))
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!)
    expect(Object.keys(files)).toContain('xl/styles.xml')
    expect(sheet).toContain('state="frozen"')
    expect(sheet).toContain('<t xml:space="preserve">HQ2449AB7KM</t>')
    expect(sheet).not.toContain('HQ2450CD1EF')
  })
})

describe('certificate documents', () => {
  it('escapes every value in the HTML', () => {
    expect(esc(`<script>"a" & 'b'</script>`)).toBe('&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;')
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const d = buildCertificate(ctx, { orderId: o.orderId, batchId: null }, COMPANY, null)
    const html = certificateHtml({ ...d, customer: { company: '<img src=x>', vatNumber: null, contactPerson: null } })
    expect(html).not.toContain('<img src=x>')
    expect(html).toContain('&lt;img src=x&gt;')
    expect(html).not.toMatch(/<script/i)
    expect(html).toContain('Preview, not issued')
    expect(html).toContain('Outstanding, still to follow')
    expect(html).toContain('Received by')
    expect(html).toContain('B2</span>')
    expect(html).toContain('4 serial numbers and 2 units without serial numbers listed.')
    expect(html).toContain('<th class="num">Supplied here</th>')
  })

  it('writes a Word file with the serials, header rows that repeat, and page numbers', async () => {
    const ctx = testContext()
    const o = twoBatchOrder(ctx)
    const d = buildCertificate(ctx, { orderId: o.orderId, batchId: null }, COMPANY, 'SC-ST1-2026-0001')
    const files = unzipSync(new Uint8Array(await certificateDocx(d)))
    const body = strFromU8(files['word/document.xml']!)
    const footer = Object.entries(files)
      .filter(([k]) => /^word\/footer\d*\.xml$/.test(k))
      .map(([, v]) => strFromU8(v))
      .join('')
    for (const serial of ['HQ2449AB7KM', 'HQ2449AB7KN', 'HQ2449AB7KP', 'HQ2450CD1EF']) expect(body).toContain(serial)
    expect(body).not.toContain('HQ2450CD1EG')
    expect(body).toContain('<w:tblHeader/>')
    expect(body).toContain('Outstanding, still to follow')
    expect(body).toContain('Supplied here')
    expect(body).toContain('No serial')
    expect(footer).toContain('NUMPAGES')
    expect(footer).toContain('SC-ST1-2026-0001')
    expect(Object.keys(files).some((k) => k.startsWith('word/media/'))).toBe(true)
  })
})
