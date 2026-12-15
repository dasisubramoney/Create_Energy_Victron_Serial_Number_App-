import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Scanner speed and a forced close in the middle of a batch. Invented order only.

type Page$ = typeof globalThis & { ce: Window['ce'] }

let app: ElectronApplication
let page: Page
let userData: string
let orderId: string

const serial = (n: number) => `HQ2451B${String(n).padStart(4, '0')}`

async function launch() {
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1366, height: 768 })
}

const liveSerials = () =>
  page.evaluate(
    async (id) =>
      (await (globalThis as Page$).ce.orders.history(id)).serials.filter((s) => !s.voidedAt).map((s) => s.serial),
    orderId
  )

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
  await launch()
  orderId = await page.evaluate(async () => {
    const ce = (globalThis as Page$).ce
    await ce.settings.update({ pcName: 'Test PC', userName: 'Stores', pcCode: 'ST1' })
    const detail = await ce.orders.save({
      orderId: null,
      header: { psOrderId: '9201', psReference: 'TESTREFRS', orderDate: '2026-12-15T00:00:00+02:00' },
      customer: { company: 'Example Solar (Pty) Ltd' },
      lines: [
        { lineId: null, reference: 'SCC075015060R', description: 'SmartSolar MPPT 75/15', qtyOrdered: 150 },
        { lineId: null, reference: 'BPC120535034R', description: 'Blue Smart IP65s Charger 12/5', qtyOrdered: 10 }
      ]
    })
    return detail.order.id
  })
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('takes 100 scans typed back to back at scanner speed, none dropped or merged', async () => {
  test.setTimeout(120_000)
  await page.evaluate((id) => {
    location.hash = `#/serialise/${id}`
  }, orderId)
  await expect(page.getByRole('button', { name: 'Start batch 1' })).toBeVisible()
  await page.keyboard.press('F9')
  await expect(page.getByText('Batch 1 started')).toBeVisible()
  await page.getByRole('row', { name: /SCC075015060R/ }).click()
  await expect(page.locator('#scan')).toBeFocused()

  // No waiting between scans: each code and its Enter follow straight on, as from a scanner.
  const started = Date.now()
  for (let n = 1; n <= 100; n++) {
    await page.keyboard.type(serial(n))
    await page.keyboard.press('Enter')
  }
  const typed = Date.now() - started
  await expect(page.getByRole('row', { name: /SCC075015060R/ })).toContainText('50', { timeout: 30_000 })
  await expect.poll(async () => (await liveSerials()).length, { timeout: 30_000 }).toBe(100)
  const saved = Date.now() - started

  const serials = await liveSerials()
  expect(new Set(serials).size).toBe(100)
  expect(serials.sort()).toEqual(Array.from({ length: 100 }, (_, i) => serial(i + 1)))
  const rate = (100 / (saved / 1000)).toFixed(1)
  process.stdout.write(`timing: 100 scans typed in ${typed} ms, all saved after ${saved} ms (${rate} scans a second)\n`)
  expect(100 / (saved / 1000)).toBeGreaterThanOrEqual(2)
})

test('loses nothing when the app is killed in the middle of a batch', async () => {
  test.setTimeout(120_000)
  // Three more scans, each confirmed on screen, then the process is killed without warning.
  for (const n of [101, 102, 103]) {
    await page.keyboard.type(serial(n))
    await page.keyboard.press('Enter')
    await expect(page.getByText(`SCC075015060R line. ${150 - n} still to scan.`)).toBeVisible()
  }
  // Half a scan in the field when the power goes: it was never accepted, so it is not kept.
  await page.keyboard.type('HQ2451B01')
  // A power cut takes the whole process tree at once: main, renderer and GPU processes.
  const child = app.process()
  const exited = new Promise((resolve) => child.once('exit', resolve))
  execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
  await exited

  await launch()
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
  // The database passed its check and nothing was rolled back.
  expect((await page.evaluate(() => (globalThis as Page$).ce.app.info())).databaseCheck.ok).toBe(true)
  expect((await liveSerials()).length).toBe(103)

  // The batch is still open and scanning carries on where it stopped.
  await page.evaluate((id) => {
    location.hash = `#/serialise/${id}`
  }, orderId)
  await expect(page.getByText('Batch 1', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'This batch, newest first' }).locator('..')).toContainText('103')
  await page.getByRole('row', { name: /SCC075015060R/ }).click()
  await page.keyboard.type(serial(104))
  await page.keyboard.press('Enter')
  await expect(page.getByText('SCC075015060R line. 46 still to scan.')).toBeVisible()
})
