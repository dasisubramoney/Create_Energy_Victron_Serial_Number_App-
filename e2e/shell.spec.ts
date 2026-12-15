import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
let userData: string

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1366, height: 768 })
})

test.afterAll(async () => {
  // A fresh profile folder makes Chromium's first shutdown slow on Windows (several seconds); allow for it.
  test.setTimeout(120_000)
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('loads from the app bundle with the four sections', async () => {
  await expect(page).toHaveURL(/^app:\/\/bundle\/index\.html#\/orders$/)
  const nav = page.getByRole('navigation', { name: 'Sections' })
  await expect(nav.getByRole('link')).toHaveText(['Orders', 'Serialise', 'Products', 'Settings'])
  await expect(page.getByText('No orders yet. Press Ctrl+I')).toBeVisible()
  await page.screenshot({ path: 'test-results/shell-orders.png' })
})

test('the renderer has no access to Node', async () => {
  const exposed = await page.evaluate(() => ({
    require: typeof (globalThis as Record<string, unknown>)['require'],
    process: typeof (globalThis as Record<string, unknown>)['process'],
    api: Object.keys((globalThis as unknown as { ce: object }).ce).sort()
  }))
  expect(exposed).toEqual({
    require: 'undefined',
    process: 'undefined',
    api: [
      'app',
      'backups',
      'company',
      'customers',
      'exports',
      'orderImport',
      'orders',
      'pricelist',
      'products',
      'scanner',
      'serialise',
      'settings'
    ]
  })
})

test('blocks network requests', async () => {
  const result = await page.evaluate(() =>
    fetch('https://example.com/').then(
      () => 'loaded',
      () => 'blocked'
    )
  )
  expect(result).toBe('blocked')
})

test('saves the user name and shows it in the header', async () => {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByText('Set your name in Settings before capturing serials')).toBeVisible()

  const name = page.getByLabel('Your name')
  await name.fill('   ')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Enter the name.')).toBeVisible()

  await name.fill('Stores')
  await page.getByLabel('PC name').fill('Dispatch PC')
  const pcCode = page.getByLabel('PC code')
  await expect(pcCode).toHaveValue(/^[0-9A-F]{4}$/)
  await pcCode.fill('st-1')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('The PC code is 2 to 6 letters or digits, for example ST1.')).toBeVisible()
  await pcCode.fill('st1')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveText('Saved.')
  await expect(page.locator('header')).toContainText('Capturing as Stores on Dispatch PC')
  await expect(page.getByText('Passed when the app opened')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('PC code')).toHaveValue('ST1')
  await page.screenshot({ path: 'test-results/shell-settings.png', fullPage: true })
})
