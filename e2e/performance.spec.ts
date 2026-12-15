import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Timings against the brief's targets: cold start under 3 s, a 500-serial export under 5 s. Invented order only.

type Page$ = typeof globalThis & { ce: Window['ce'] }

let app: ElectronApplication
let page: Page
let userData: string
let orderId: string

const report = (line: string) => process.stdout.write(`timing: ${line}\n`)

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('starts to the Orders screen in under 3 seconds', async () => {
  // The first start creates the database; the second is the one a user sees every morning.
  for (const run of ['first start', 'second start']) {
    const started = Date.now()
    app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
    page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
    const took = Date.now() - started
    report(`${run} (development build) ${took} ms`)
    expect(took).toBeLessThan(3000)
    if (run === 'first start') await app.close()
  }
  await page.setViewportSize({ width: 1366, height: 768 })
})

test('saves a 500-serial order as PDF, Word, CSV and Excel in under 5 seconds each', async () => {
  test.setTimeout(180_000)
  const exportFolder = join(userData, 'Exports')
  mkdirSync(exportFolder)
  orderId = await page.evaluate(async (folder) => {
    const ce = (globalThis as Page$).ce
    await ce.settings.update({ pcName: 'Test PC', userName: 'Stores', pcCode: 'ST1' })
    const { defaultExportFolder: _, ...company } = await ce.company.get()
    void _
    await ce.company.update({ ...company, exportFolder: folder })
    const detail = await ce.orders.save({
      orderId: null,
      header: { psOrderId: '9301', psReference: 'TESTREFPF', orderDate: '2026-12-15T00:00:00+02:00' },
      customer: { company: 'Example Solar (Pty) Ltd' },
      lines: [
        { lineId: null, reference: 'SCC075015060R', description: 'SmartSolar MPPT 75/15', qtyOrdered: 200 },
        { lineId: null, reference: 'SCC110020060R', description: 'SmartSolar MPPT 100/20', qtyOrdered: 150 },
        { lineId: null, reference: 'PMP122305102', description: 'MultiPlus-II 12/3000/120-32', qtyOrdered: 100 },
        { lineId: null, reference: 'BPC120535034R', description: 'Blue Smart IP65s Charger 12/5', qtyOrdered: 50 }
      ]
    })
    const id = detail.order.id
    const { view } = await ce.serialise.startBatch(id)
    const batchId = view.openBatch!.id
    let n = 0
    for (const line of detail.lines) {
      for (let i = 0; i < line.ordered; i++) {
        n++
        await ce.serialise.scan({
          batchId,
          lineId: line.lineId,
          code: `HQ2451C${String(n).padStart(4, '0')}`,
          method: 'scan'
        })
      }
    }
    await ce.serialise.finishBatch(batchId)
    return id
  }, exportFolder)

  const order = await page.evaluate(async (id) => (await (globalThis as Page$).ce.exports.screen(id)).order, orderId)
  expect(order.done).toBe(500)

  for (const format of ['pdf', 'docx', 'csv', 'xlsx'] as const) {
    const { took, filePath } = await page.evaluate(
      async ({ id, format }) => {
        const started = performance.now()
        const result = await (globalThis as Page$).ce.exports.save({ orderId: id, format })
        return { took: Math.round(performance.now() - started), filePath: result.filePath }
      },
      { id: orderId, format }
    )
    report(`500-serial ${format} export ${took} ms, ${Math.round(statSync(filePath).size / 1024)} KB`)
    expect(took).toBeLessThan(5000)
  }
})
