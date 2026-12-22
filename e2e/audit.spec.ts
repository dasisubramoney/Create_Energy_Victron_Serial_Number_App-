import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Screenshots of every screen in its main states, and both certificate formats, for the design audit
// against section B of the brief. Everything lands in test-results/audit. Invented orders only.

type Page$ = typeof globalThis & { ce: Window['ce'] }

const OUT = resolve('test-results/audit')
const PRICELIST = 'brief/Pricelist_Victron_SAR_2026-Q4_Web.pdf'

// One app and one database for the whole walk-through: a failure stops the rest instead of starting over.
test.describe.configure({ mode: 'serial' })

let app: ElectronApplication
let page: Page
let userData: string
let shot = 0

async function snap(name: string, fullPage = true) {
  shot++
  await page.screenshot({ path: join(OUT, `${String(shot).padStart(2, '0')}-${name}.png`), fullPage })
}

async function go(hash: string) {
  await page.evaluate((h) => {
    location.hash = h
  }, hash)
}

const nav = (name: string) => page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name })

async function scan(code: string) {
  await expect(page.locator('#scan')).toBeFocused()
  await page.keyboard.type(code)
  await page.keyboard.press('Enter')
}

test.beforeAll(async () => {
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('empty states on a new PC', async () => {
  await snap('orders-empty', false)
  await nav('Serialise').click()
  await snap('serialise-no-order', false)
  await nav('Products').click()
  await expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible()
  await snap('products-empty', false)
  await nav('Settings').click()
  await expect(page.getByRole('region', { name: 'Backups' })).toBeVisible()
  await snap('settings-new-pc')
  // Exports go to the test profile, never to the real Documents folder.
  const exportFolder = join(userData, 'Exports')
  mkdirSync(exportFolder)
  await page.evaluate(async (folder) => {
    const ce = (globalThis as Page$).ce
    await ce.settings.update({ pcName: 'Stores PC', userName: 'Stores', pcCode: 'ST1' })
    const { defaultExportFolder: _, ...company } = await ce.company.get()
    void _
    await ce.company.update({ ...company, exportFolder: folder })
  }, exportFolder)
  await page.reload()
})

test('price list dry run', async () => {
  test.skip(!existsSync(PRICELIST), 'price list not present')
  await nav('Products').click()
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog
  }, resolve(PRICELIST))
  await page.getByRole('button', { name: 'Update price list' }).click()
  await expect(page.getByText('Update price list, dry run. Nothing saved yet')).toBeVisible({ timeout: 15_000 })
  await snap('pricelist-dry-run')
  await page.getByRole('button', { name: /^Apply/ }).click()
  await expect(page.getByText(/Price list 2026-Q4 applied/)).toBeVisible({ timeout: 15_000 })
  await snap('products-list', false)
})

test('new order form and its checks', async () => {
  await nav('Orders').click()
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
  await page.keyboard.press('Control+n')
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible()
  await snap('order-new-blank')
  await page.getByLabel('Line 1 quantity').fill('0')
  await page.keyboard.press('Control+s')
  await snap('order-new-errors')
})

test('orders in every status', async () => {
  await page.evaluate(async () => {
    const ce = (globalThis as Page$).ce
    const make = async (id: string, ref: string, company: string, lines: [string, string, number][]) =>
      ce.orders.save({
        orderId: null,
        header: {
          psOrderId: id,
          psReference: ref,
          invoiceNo: `TAXINVOICE00${id}`,
          orderDate: '2026-12-14T09:30:00+02:00'
        },
        customer: { company, vatNumber: '4000000001' },
        lines: lines.map(([reference, description, qtyOrdered]) => ({
          lineId: null,
          reference,
          description,
          qtyOrdered
        }))
      })
    const fill = async (orderId: string, prefix: string, all: boolean) => {
      const { view } = await ce.serialise.startBatch(orderId, 'GRV-2204')
      const batchId = view.openBatch!.id
      let n = 0
      for (const line of view.detail.lines) {
        const take = all ? line.ordered : Math.ceil(line.ordered / 2)
        if (!line.requiresSerial) {
          await ce.serialise.count({ batchId, lineId: line.lineId, qty: take })
          continue
        }
        for (let i = 0; i < take; i++) {
          n++
          await ce.serialise.scan({
            batchId,
            lineId: line.lineId,
            code: `${prefix}${String(n).padStart(4, '0')}`,
            method: 'scan'
          })
        }
      }
      await ce.serialise.finishBatch(batchId)
    }
    await make('9501', 'TESTREFAA', 'Example Solar (Pty) Ltd', [
      ['SCC110020060R', 'SmartSolar MPPT 100/20', 4],
      ['PMP122305102', 'MultiPlus-II 12/3000/120-32', 2]
    ])
    const part = await make('9502', 'TESTREFAB', 'Example Installations CC', [
      ['SCC075015060R', 'SmartSolar MPPT 75/15', 6],
      ['BPP900450100', 'Cerbo GX', 2],
      ['ASS030530200', 'Battery cable 2m', 4]
    ])
    await fill(part.order.id, 'HQ2450AA', false)
    const full = await make('9503', 'TESTREFAC', 'Example Farm Supplies', [
      ['SCC110020060R', 'SmartSolar MPPT 100/20', 3],
      ['ASS030530200', 'Battery cable 2m', 2]
    ])
    await fill(full.order.id, 'HQ2450BB', true)
    const cancelled = await make('9504', 'TESTREFAD', 'Example Solar (Pty) Ltd', [
      ['BPC120535034R', 'Blue Smart IP65s Charger 12/5', 1]
    ])
    await ce.orders.cancel(cancelled.order.id, 'Customer bought locally')
  })
  await nav('Products').click()
  await nav('Orders').click()
  await expect(page.getByRole('row', { name: /9504/ })).toBeVisible()
  await snap('orders-list', false)
  await page.getByRole('searchbox').fill('HQ2450AA0002')
  await expect(page.getByText('Serial HQ2450AA0002 is on this order.')).toBeVisible()
  await snap('orders-found-by-serial', false)
})

test('serialise screen, every scan result', async () => {
  await page.getByRole('searchbox').fill('')
  await page.getByRole('row', { name: /9501/ }).getByRole('link').first().click()
  await page.getByRole('button', { name: 'Serialise' }).click()
  await expect(page.getByRole('button', { name: 'Start batch 1' })).toBeVisible()
  await snap('serialise-before-batch', false)
  await page.keyboard.press('F9')
  await expect(page.getByText('Batch 1 started')).toBeVisible()
  await scan('HQ2449AB7KM')
  await expect(page.getByRole('alertdialog', { name: 'Pick a line' })).toBeVisible()
  await snap('serialise-pick-line', false)
  await page.keyboard.press('1')
  await snap('serialise-accepted', false)
  await scan('HQ2449AB7KM')
  await snap('serialise-duplicate', false)
  await scan('8719076041234')
  await snap('serialise-product-code', false)
  await page.getByRole('row', { name: /SCC110020060R/ }).click()
  await scan('AB12')
  await snap('serialise-format-warning', false)
  await scan('HQ2449AB7KN')
  await scan('HQ2449AB7KP')
  await scan('HQ2449AB7KQ')
  await expect(page.getByText(/Line full/).first()).toBeVisible()
  await snap('serialise-line-full', false)
  await page.getByRole('button', { name: /^No serial number: PMP122305102/ }).click()
  await page.getByLabel('Units in this batch').fill('5')
  await page.keyboard.press('Enter')
  await snap('serialise-count-too-many', false)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+f')
  await snap('serialise-find-order', false)
  await page.keyboard.press('Escape')
})

test('order history, export screen and both certificates', async () => {
  test.setTimeout(120_000)
  const files = await page.evaluate(async () => {
    const ce = (globalThis as Page$).ce
    const list = await ce.orders.list({ query: '9502' })
    const orderId = list.rows[0]!.id
    const pdf = await ce.exports.save({ orderId, format: 'pdf' })
    const history = await ce.orders.history(orderId)
    await ce.orders.voidSerial(history.serials[0]!.id, 'Unit returned faulty, replaced from stock')
    const docx = await ce.exports.save({ orderId, format: 'docx' })
    const xlsx = await ce.exports.save({ orderId, format: 'xlsx' })
    return { orderId, pdf: pdf.filePath, docx: docx.filePath, xlsx: xlsx.filePath }
  })
  copyFileSync(files.pdf, join(OUT, 'certificate.pdf'))
  copyFileSync(files.docx, join(OUT, 'certificate.docx'))
  copyFileSync(files.xlsx, join(OUT, 'serial-list.xlsx'))

  await go(`#/orders/${files.orderId}`)
  await expect(page.getByRole('region', { name: 'History' })).toBeVisible()
  await snap('order-edit-history')
  await go(`#/orders/${files.orderId}/export`)
  await expect(page.getByText('What to export')).toBeVisible()
  await snap('export-screen')
})

test('backups and restore question', async () => {
  await nav('Settings').click()
  const backups = page.getByRole('region', { name: 'Backups' })
  await backups.getByRole('button', { name: /Back up now/ }).click()
  const restore = backups.getByRole('button', { name: /^Restore the backup from/ }).first()
  await expect(restore).toBeVisible()
  await snap('settings-with-backups')
  await restore.click()
  await expect(page.getByRole('alertdialog', { name: 'Restore a backup' })).toBeVisible()
  await snap('settings-restore-question', false)
})
