import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CeApi } from '../src/preload/index'

/** The preload API inside page.evaluate. */
type Page$ = { ce: CeApi }

// Invented test order and customer. The company details stay at what the brief gives
// (name and website); nothing else is made up for the letterhead.

let app: ElectronApplication
let page: Page
let userData: string
let exportDir: string

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
  exportDir = mkdtempSync(join(tmpdir(), 'ce-serials-exports-'))
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Settings' }).click()
  await page.getByLabel('Your name').fill('Stores')
  await page.getByLabel('PC code').fill('ST1')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved.').first()).toBeVisible()
  // Exports go to a temporary folder, not the user's Documents.
  await page.evaluate(async (folder) => {
    const { defaultExportFolder, ...company } = await (globalThis as unknown as Page$).ce.company.get()
    void defaultExportFolder
    await (globalThis as unknown as Page$).ce.company.update({ ...company, exportFolder: folder })
  }, exportDir)
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(exportDir, { recursive: true, force: true })
})

const LINES = [
  ['SCC075015060R', 'SmartSolar MPPT 75/15 Retail', 60],
  ['SCC110020060R', 'SmartSolar MPPT 100/20 (up to 48V) Retail', 60],
  ['PIN122510200', 'Phoenix Inverter 12/250 230V VE.Direct IEC', 40],
  ['BPC120535034R', 'Blue Smart IP65s Charger 12/5 Retail', 30],
  ['ASS030530230', 'VE.Direct Cable 3m', 10]
] as const

const serial = (batch: number, n: number) => `HQ24${49 + batch}A${String(n).padStart(4, '0')}`

/** Scans through the app's own API, line by line, as the scan field does. */
async function scanMany(batchId: string, plan: { lineId: string; count: number; batch: number; from: number }[]) {
  await page.evaluate(
    async ({ batchId, plan, codes }) => {
      let i = 0
      for (const p of plan) {
        for (let k = 0; k < p.count; k++) {
          const r = await (globalThis as unknown as Page$).ce.serialise.scan({
            batchId,
            code: codes[i++]!,
            lineId: p.lineId,
            method: 'scan'
          })
          if (r.outcome.kind !== 'accepted') throw new Error(`scan refused: ${JSON.stringify(r.outcome)}`)
        }
      }
    },
    {
      batchId,
      plan,
      codes: plan.flatMap((p) => Array.from({ length: p.count }, (_, k) => serial(p.batch, p.from + k)))
    }
  )
}

test('exports a part-serialised order with two batches', async () => {
  test.setTimeout(180_000)

  // The order, typed in through the form.
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
  await page.keyboard.press('Control+n')
  await page.getByLabel('Order ID').fill('9002')
  await page.getByLabel('Reference', { exact: true }).fill('TESTREFAD')
  await page.getByLabel('Invoice').fill('TAXINVOICE000124')
  await page.getByLabel('Delivery slip').fill('DEL000457')
  await page.getByLabel('Customer company').fill('Example Solar (Pty) Ltd')
  await page.getByLabel('VAT number').fill('4000000001')
  for (const [i, [ref, description, qty]] of LINES.entries()) {
    if (i > 0) await page.getByRole('button', { name: 'Add line' }).click()
    await page.getByLabel(`Line ${i + 1} reference`).fill(ref)
    await page.getByLabel(`Line ${i + 1} product`).fill(description)
    await page.getByLabel(`Line ${i + 1} quantity`).fill(String(qty))
  }
  await page.keyboard.press('Control+s')
  await expect(page).toHaveURL(/#\/orders\/[0-9a-f-]{36}$/)
  const orderId = page.url().split('/').pop()!

  // Batch 1: two serials through the scan field, the rest through the API.
  await page.getByRole('button', { name: 'Serialise' }).click()
  await expect(page.getByRole('button', { name: 'Start batch 1' })).toBeVisible()
  await page.keyboard.press('F9')
  await expect(page.getByText('Batch 1 started')).toBeVisible()
  await page.getByRole('row', { name: /SCC075015060R/ }).click()
  await expect(page.getByText('Scanning to SCC075015060R')).toBeVisible()
  for (const [i, code] of [serial(1, 1), serial(1, 2)].entries()) {
    await expect(page.locator('#scan')).toBeFocused()
    await page.keyboard.type(code)
    await page.keyboard.press('Enter')
    await expect(page.getByText(`SCC075015060R line. ${59 - i} still to scan.`)).toBeVisible()
  }
  const view = await page.evaluate((id) => (globalThis as unknown as Page$).ce.serialise.view(id), orderId)
  const lineIds = view.detail.lines.map((l) => l.lineId)
  await scanMany(view.openBatch!.id, [
    { lineId: lineIds[0]!, count: 38, batch: 1, from: 3 },
    { lineId: lineIds[1]!, count: 30, batch: 1, from: 41 },
    { lineId: lineIds[2]!, count: 12, batch: 1, from: 71 }
  ])
  await page.keyboard.press('F10')
  await expect(page.getByText('Batch 1 finished')).toBeVisible()

  // Batch 2 with a stock ref.
  await expect(page.getByRole('button', { name: 'Start batch 2' })).toBeVisible()
  await page.getByLabel('Stock ref').fill('GRV-1182')
  await page.keyboard.press('F9')
  await expect(page.getByText('Batch 2 started')).toBeVisible()
  const view2 = await page.evaluate((id) => (globalThis as unknown as Page$).ce.serialise.view(id), orderId)
  await scanMany(view2.openBatch!.id, [
    { lineId: lineIds[0]!, count: 20, batch: 2, from: 1 },
    { lineId: lineIds[1]!, count: 30, batch: 2, from: 21 },
    { lineId: lineIds[3]!, count: 18, batch: 2, from: 51 }
  ])
  // Six of the ten cables, which carry no serial numbers, are counted.
  await page.evaluate(
    ({ batchId, lineId }) => (globalThis as unknown as Page$).ce.serialise.count({ batchId, lineId, qty: 6 }),
    { batchId: view2.openBatch!.id, lineId: lineIds[4]! }
  )
  await page.keyboard.press('F10')
  await expect(page.getByText('Batch 2 finished')).toBeVisible()

  // Export screen from the serialise screen.
  await page.keyboard.press('Control+e')
  await expect(page.getByText('What to export')).toBeVisible()
  // Straight after F10, the batch just finished is chosen. This export is for the full order.
  await expect(page.getByLabel('Batch 2')).toBeChecked()
  await page.getByLabel('Full order').check()
  await expect(page.getByText('Part serialised: 44 outstanding')).toBeVisible()
  await expect(page.getByText('156 of 200 units captured in 2 batches, 44 outstanding')).toBeVisible()
  await expect(page.getByText(/68 serials, 6 without serial/)).toBeVisible()
  await expect(page.getByText('SC-ST1-2026-0001')).toBeVisible()
  await page.screenshot({ path: 'test-results/export-screen.png' })

  // Preview opens the PDF in its own window; nothing is saved.
  await page.getByRole('button', { name: /^Preview/ }).click()
  // The print window is hidden and closes itself; the preview is the window showing the PDF.
  await expect.poll(() => app.windows().some((w) => w.url().endsWith('.pdf')), { timeout: 15_000 }).toBe(true)
  const preview = app.windows().find((w) => w.url().endsWith('.pdf'))!
  await expect(preview).toHaveURL(/^app:\/\/doc\/[0-9a-f-]+\.pdf$/)
  // Playwright cannot photograph the PDF viewer, so the window is captured by Electron itself.
  await expect
    .poll(
      async () => {
        const png = await app.evaluate(async ({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('.pdf'))
          const image = await win!.capturePage()
          return image.toPNG().toString('base64')
        })
        writeFileSync('test-results/export-preview.png', Buffer.from(png, 'base64'))
        return png.length
      },
      { timeout: 15_000, intervals: [1000] }
    )
    .toBeGreaterThan(60_000)
  await preview.close()
  expect(readdirSync(exportDir)).toEqual([])

  // The four exports.
  const started = Date.now()
  await page.getByRole('button', { name: /^Export Certificate PDF/ }).click()
  await expect(page.getByText('Exported SC-ST1-2026-0001')).toBeVisible({ timeout: 15_000 })
  const pdfMs = Date.now() - started
  await expect(page.getByText('Batches 1 and 2 are now locked.')).toBeVisible()

  await page.getByLabel('Certificate, Word').check()
  await page.getByRole('button', { name: /^Export Certificate Word/ }).click()
  await expect(page.getByText('Exported SC-ST1-2026-0002')).toBeVisible({ timeout: 15_000 })

  await page.getByLabel('Batch 2').check()
  await page.getByLabel('Certificate, PDF').check()
  await page.getByRole('button', { name: /^Export Certificate PDF/ }).click()
  await expect(page.getByText('Exported SC-ST1-2026-0003')).toBeVisible({ timeout: 15_000 })

  await page.getByLabel('Full order').check()
  await page.getByLabel('Serial list, CSV').check()
  await page.getByRole('button', { name: /^Export Serial list CSV/ }).click()
  await expect(page.getByText('Exported the serial list as CSV')).toBeVisible()
  await page.getByLabel('Serial list, Excel').check()
  await page.getByRole('button', { name: /^Export Serial list Excel/ }).click()
  await expect(page.getByText('Exported the serial list as Excel')).toBeVisible()

  await expect(page.getByRole('row', { name: /SC-ST1-2026-0003/ })).toContainText('Batch 2')
  await page.screenshot({ path: 'test-results/export-history.png', fullPage: true })

  const files = readdirSync(exportDir).sort()
  expect(files).toEqual([
    expect.stringMatching(/^9002_Example-Solar-Pty-Ltd_serials_\d{4}-\d{2}-\d{2}\.csv$/),
    expect.stringMatching(/^9002_Example-Solar-Pty-Ltd_serials_\d{4}-\d{2}-\d{2}\.docx$/),
    expect.stringMatching(/^9002_Example-Solar-Pty-Ltd_serials_\d{4}-\d{2}-\d{2}\.pdf$/),
    expect.stringMatching(/^9002_Example-Solar-Pty-Ltd_serials_\d{4}-\d{2}-\d{2}\.xlsx$/),
    expect.stringMatching(/^9002_Example-Solar-Pty-Ltd_serials_batch2_\d{4}-\d{2}-\d{2}\.pdf$/)
  ])
  for (const f of files) expect(statSync(join(exportDir, f)).size).toBeGreaterThan(1000)
  mkdirSync('test-results/exports', { recursive: true })
  for (const f of files) copyFileSync(join(exportDir, f), join('test-results/exports', f))
  test.info().annotations.push({ type: 'timing', description: `PDF export of 150 serials took ${pdfMs} ms` })
  expect(pdfMs).toBeLessThan(5000)

  // A locked batch: the order page shows history, and voiding needs a reason.
  await page.getByRole('link', { name: 'Back to order' }).click()
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible()
  // Batch 2 has 68 serials, so its list starts folded.
  await page.locator('summary', { hasText: 'Batch 2' }).click()
  const row = page.getByRole('row', { name: new RegExp(serial(2, 51)) })
  await row.getByRole('button', { name: 'Void' }).click()
  await page.getByLabel(`Reason for voiding ${serial(2, 51)}`).fill('Unit swapped at packing')
  await page.keyboard.press('Enter')
  await expect(row).toContainText('Voided')
  await expect(row).toContainText('Unit swapped at packing')
  await row.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/order-history.png' })
})
