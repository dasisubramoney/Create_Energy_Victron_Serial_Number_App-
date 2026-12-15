import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let app: ElectronApplication
let page: Page
let userData: string

/** Makes the next file dialog in main return this path, as if the user picked it. */
async function pickFile(path: string) {
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog
  }, path)
}

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Settings' }).click()
  await page.getByLabel('Your name').fill('Stores')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
})

test.afterAll(async () => {
  // A fresh profile folder makes Chromium's first shutdown slow on Windows (several seconds); allow for it.
  test.setTimeout(120_000)
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('reads the price list, shows the dry run and applies it', async () => {
  // The client's Victron price list is not in the public repository.
  test.skip(!existsSync('brief/Pricelist_Victron_SAR_2026-Q4_Web.pdf'), 'price list not present')
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Products' }).click()
  await pickFile(resolve('brief/Pricelist_Victron_SAR_2026-Q4_Web.pdf'))
  const started = Date.now()
  await page.getByRole('button', { name: 'Update price list' }).click()
  await expect(page.getByText('Update price list, dry run. Nothing saved yet')).toBeVisible({ timeout: 10_000 })
  expect(Date.now() - started).toBeLessThan(5000)

  const report = page.getByRole('table').first()
  await expect(report.getByRole('row', { name: /Article numbers read/ })).toContainText('921')
  await expect(report.getByRole('row', { name: /Products in this list/ })).toContainText('908')
  await expect(report.getByRole('row', { name: /^New/ })).toContainText('908')
  await page.screenshot({ path: 'test-results/pricelist-dry-run.png' })

  await page.getByRole('button', { name: 'Apply 908 products' }).click()
  await expect(page.getByText('Price list 2026-Q4 applied.')).toBeVisible()
  await expect(page.getByText('908 added')).toBeVisible()
  const applied = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Applied' }) })
  await expect(applied.getByRole('row', { name: /2026-Q4/ })).toContainText('Stores')
  await expect(page.getByRole('heading', { name: 'Product list' })).toBeVisible()
  await page.screenshot({ path: 'test-results/products-after-import.png' })
})

// The real sample order holds personal information and is not in the repository. No screenshot is taken.
test('imports the sample PrestaShop order when it is present', async () => {
  test.skip(!existsSync('brief/sample-order-7561.pdf'), 'sample order not present')
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
  await pickFile(resolve('brief/sample-order-7561.pdf'))
  const started = Date.now()
  await page.keyboard.press('Control+i')
  await expect(page.getByText('Import PrestaShop order, review. Nothing saved yet')).toBeVisible()
  expect(Date.now() - started).toBeLessThan(2000)
  await expect(page.getByText(/20 lines read of 20/)).toBeVisible()
  await expect(page.getByText(/supplier reference is PIN121371100/)).toBeVisible()
  await expect(page.getByText(/Not in the price list, added as a new product/).first()).toBeVisible()

  await page.getByRole('button', { name: 'Save order 7561' }).click()
  await expect(page).toHaveURL(/#\/orders\/[0-9a-f-]{36}$/)
  await expect(page.getByText('Imported with 20 lines.')).toBeVisible()

  await page.getByRole('link', { name: 'Back to orders' }).click()
  await pickFile(resolve('brief/sample-order-7561.pdf'))
  await page.getByRole('button', { name: /Import PrestaShop order/ }).click()
  await expect(page.getByText(/is already in the app/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Nothing new to add' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel' }).click()
})
