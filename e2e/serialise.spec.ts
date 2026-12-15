import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Test data only: an invented order and customer, typed in through the manual order form.

let app: ElectronApplication
let page: Page
let userData: string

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

/** Types a code into the focused scan field the way a scanner does: fast keystrokes, then Enter. */
async function scan(code: string) {
  await expect(page.locator('#scan')).toBeFocused()
  await page.keyboard.type(code)
  await page.keyboard.press('Enter')
}

const banner = () => page.locator('[role=status], [role=alert]').filter({ hasNotText: /^$/ }).last()

test('types in a manual order', async () => {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
  await page.keyboard.press('Control+n')
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible()

  await page.getByLabel('Order ID').fill('9001')
  await page.getByLabel('Reference', { exact: true }).fill('TESTREFAB')
  await page.getByLabel('Invoice').fill('TAXINVOICE000123')
  await page.getByLabel('Customer company').fill('Example Solar (Pty) Ltd')
  await page.getByLabel('VAT number').fill('4000000001')

  const lines = [
    ['SCC110020060R', 'SmartSolar MPPT 100/20', '3'],
    ['PMP122305102', 'MultiPlus-II 12/3000/120-32', '2'],
    ['ASS030530200', 'Battery cable 2m', '2']
  ] as const
  for (const [i, [ref, description, qty]] of lines.entries()) {
    if (i > 0) await page.getByRole('button', { name: 'Add line' }).click()
    await page.getByLabel(`Line ${i + 1} reference`).fill(ref)
    await page.getByLabel(`Line ${i + 1} product`).fill(description)
    await page.getByLabel(`Line ${i + 1} quantity`).fill(qty)
  }
  await page.keyboard.press('Control+s')
  await expect(page).toHaveURL(/#\/orders\/[0-9a-f-]{36}$/)
  await expect(page.getByText('Open: 7 outstanding')).toBeVisible()
  await page.screenshot({ path: 'test-results/order-edit.png' })
})

test('serialises the order with simulated scans', async () => {
  await page.getByRole('button', { name: 'Serialise' }).click()
  await expect(page.getByRole('button', { name: 'Start batch 1' })).toBeVisible()
  await page.keyboard.press('F9')
  await expect(page.getByText('Batch 1 started')).toBeVisible()
  // While a batch is open, the export button opens the order's export.
  await expect(page.getByRole('link', { name: /^Export Ctrl\+E$/ })).toBeVisible()

  // Two lines can take a serial, so the app asks which one.
  await scan('HQ2449AB7KM')
  await expect(page.getByRole('alertdialog', { name: 'Pick a line' })).toBeVisible()
  await page.keyboard.press('1')
  await expect(banner()).toContainText('Accepted')
  await expect(banner()).toContainText('SCC110020060R line. 2 still to scan.')

  // Click the MPPT line: every scan now goes to it.
  await page.getByRole('row', { name: /SCC110020060R/ }).click()
  await expect(banner()).toContainText('Scanning to SCC110020060R')
  await expect(page.getByRole('button', { name: /Scan to SCC110020060R/ })).toHaveAttribute('aria-pressed', 'true')
  await scan('HQ2449AB7KN')
  await expect(banner()).toContainText('1 still to scan.')

  await scan('HQ2449AB7KM')
  await expect(banner()).toContainText('Duplicate')
  await expect(banner()).toContainText('already on this order')

  await scan('8719076041234')
  await expect(banner()).toContainText('Product code')

  await scan('HQ2449AB7KP')
  await expect(banner()).toContainText('SCC110020060R line is complete. Click the next product to scan.')
  await scan('HQ2449AB7KQ')
  await expect(banner()).toContainText('Line full')

  // Undo takes the last accepted serial off; scan it again.
  await page.keyboard.press('Control+z')
  await expect(banner()).toContainText('Undone')
  await expect(page.getByRole('row', { name: /SCC110020060R/ })).toContainText('1')
  await scan('HQ2449AB7KP')
  await expect(banner()).toContainText('Accepted')

  // Click the next product and carry on in the same batch.
  await page.getByRole('row', { name: /PMP122305102/ }).click()
  await expect(page.locator('#scan')).toBeFocused()
  await scan('HQ2450CD1EF')
  await expect(banner()).toContainText('PMP122305102 line. 1 still to scan.')
  await page.screenshot({ path: 'test-results/serialise-scanning.png' })

  await scan('HQ2450CD1EG')
  await expect(banner()).toContainText('PMP122305102 line is complete.')
  await scan('HQ2450CD1EH')
  await expect(banner()).toContainText('Line full')

  // The battery cable has no serial numbers: count it instead.
  await expect(page.getByText('Part serialised: 2 outstanding')).toBeVisible()
  await page.getByRole('button', { name: 'Count: ASS030530200 Battery cable 2m' }).click()
  const count = page.getByRole('form', { name: 'Count without serial numbers' })
  await expect(count).toContainText('2 still to capture.')
  await page.getByLabel('Units in this batch').fill('3')
  await page.keyboard.press('Enter')
  await expect(count).toContainText('Enter 2 or fewer.')
  await page.getByLabel('Units in this batch').fill('2')
  await page.keyboard.press('Enter')
  await expect(banner()).toContainText('Counted 2 units')
  await expect(banner()).toContainText('Every unit on this order is captured')
  await expect(page.getByText('Fully serialised').first()).toBeVisible()
  await expect(page.locator('#scan')).toBeFocused()

  // Alt+0 releases the line; with nothing left anywhere the order is full.
  await page.keyboard.press('Alt+0')
  await scan('HQ2450CD1EH')
  await expect(banner()).toContainText('Order full')

  const feed = page.getByRole('heading', { name: 'This batch, newest first' }).locator('..')
  await expect(feed).toContainText('7')
  await expect(feed.locator('..')).toContainText('2 units, no serial')
  await page.screenshot({ path: 'test-results/serialise-complete.png' })

  await page.keyboard.press('F10')
  await expect(page.getByText('Batch 1 finished')).toBeVisible()
  await expect(page.getByText('5 serials and 2 units without serial numbers saved.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start batch 2' })).toBeVisible()
})

test('counts a serial-tracked unit that came without a serial number', async () => {
  await page.getByRole('link', { name: 'Edit order' }).click()
  await page.getByLabel('Line 1 quantity').fill('4')
  await page.keyboard.press('Control+s')
  await expect(page.getByText('Part serialised: 1 outstanding')).toBeVisible()
  await page.getByRole('button', { name: 'Serialise' }).click()
  await expect(page.getByRole('button', { name: 'Start batch 2' })).toBeVisible()
  await page.keyboard.press('F9')
  await expect(page.getByText('Batch 2 started')).toBeVisible()

  // Click the MPPT line, then Alt+N: no serial number on this unit.
  await page.getByRole('row', { name: /SCC110020060R/ }).click()
  await page.keyboard.press('Alt+n')
  await expect(page.getByRole('form', { name: 'Count without serial numbers' })).toContainText(
    'No serial number. 1 still to capture.'
  )
  await page.getByLabel('Units in this batch').fill('1')
  await page.screenshot({ path: 'test-results/serialise-no-serial.png' })
  await page.keyboard.press('Enter')
  await expect(banner()).toContainText('Counted 1 unit')
  const mppt = page.getByRole('row', { name: /SCC110020060R/ })
  await expect(mppt).toContainText('Complete')

  // Ctrl+Z takes the count off again, and the button puts it back.
  await page.keyboard.press('Control+z')
  await expect(banner()).toContainText('1 unit without serial numbers removed from SCC110020060R.')
  await page.getByRole('button', { name: 'No serial number: SCC110020060R SmartSolar MPPT 100/20' }).click()
  await page.getByLabel('Units in this batch').fill('1')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Fully serialised').first()).toBeVisible()
  await page.keyboard.press('F10')
  await expect(page.getByText('Batch 2 finished')).toBeVisible()
  await expect(page.getByText('Press Ctrl+E to export this batch, or F9 to start another.')).toBeVisible()

  // Straight after the batch, Ctrl+E opens the export with that batch chosen.
  await expect(page.getByRole('link', { name: 'Export batch 2' })).toBeVisible()
  await page.screenshot({ path: 'test-results/serialise-batch-finished.png' })
  await page.keyboard.press('Control+e')
  await expect(page.getByText('What to export')).toBeVisible()
  await expect(page.getByLabel('Batch 2')).toBeChecked()
  await page.getByRole('main').getByRole('link', { name: 'Serialise' }).click()

  // The order page lists the count in its history, where it can be voided.
  await page.getByRole('link', { name: 'Edit order' }).click()
  const history = page.getByRole('region', { name: 'History' })
  await expect(history).toContainText('1 unit, no serial')
  await history.getByRole('link', { name: 'Export batch 1' }).click()
  await expect(page.getByLabel('Batch 1')).toBeChecked()
  await page.getByRole('link', { name: 'Back to order' }).click()
})

test('lists the order and finds it by serial', async () => {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Orders' }).click()
  const row = page.getByRole('row', { name: /9001/ })
  await expect(row).toContainText('Example Solar (Pty) Ltd')
  await expect(row).toContainText('Fully serialised')
  await page.screenshot({ path: 'test-results/orders-list.png' })

  await page.getByRole('searchbox').fill('HQ2450CD1EG')
  await expect(page.getByText('Serial HQ2450CD1EG is on this order.')).toBeVisible()
})
