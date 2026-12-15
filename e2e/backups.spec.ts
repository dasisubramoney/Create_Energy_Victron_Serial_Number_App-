import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Test data only: an invented order. Backups go to a temporary folder.

type Page$ = typeof globalThis & { ce: Window['ce'] }

let app: ElectronApplication
let page: Page
let userData: string
let backupDir: string

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
  backupDir = mkdtempSync(join(tmpdir(), 'ce-serials-backups-'))
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.evaluate(async () => {
    const ce = (globalThis as Page$).ce
    await ce.settings.update({ pcName: 'Test PC', userName: 'Stores', pcCode: 'ST1' })
  })
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(backupDir, { recursive: true, force: true })
})

const addOrder = (id: string) =>
  page.evaluate(
    (psOrderId) =>
      (globalThis as Page$).ce.orders.save({
        orderId: null,
        header: { psOrderId, psReference: 'TESTREFBK', orderDate: '2026-12-15T00:00:00+02:00' },
        customer: { company: 'Example Solar (Pty) Ltd' },
        lines: [{ lineId: null, reference: 'SCC110020060R', description: 'SmartSolar MPPT 100/20', qtyOrdered: 2 }]
      }),
    id
  )

test('makes the daily backup, then backs up to a chosen folder and restores it', async () => {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Settings' }).click()
  const panel = page.getByRole('region', { name: 'Backups' })

  // The first open of the day makes a backup in the app's own folder, and says it should move.
  await expect(panel.getByRole('row', { name: /Daily/ })).toBeVisible({ timeout: 15_000 })
  await expect(panel).toContainText('Choose a OneDrive folder')

  // Choose a folder. The dialog is answered from the test.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [folder] })
  }, backupDir)
  await panel.getByRole('button', { name: 'Choose folder' }).click()
  await expect(panel).toContainText(backupDir)
  await expect(panel).not.toContainText('Choose a OneDrive folder')

  await addOrder('9101')
  await panel.getByRole('button', { name: 'Back up now' }).click()
  await expect(panel).toContainText('Backed up to')
  await expect(panel.getByRole('row', { name: /Manual/ })).toBeVisible()
  expect(readdirSync(backupDir)).toEqual([
    expect.stringMatching(/^ce-serials_ST1_\d{4}-\d{2}-\d{2}_\d{6}_manual\.sqlite$/)
  ])

  // An order captured after the backup.
  await addOrder('9102')

  await panel
    .getByRole('row', { name: /Manual/ })
    .getByRole('button', { name: /Restore the backup/ })
    .click()
  const confirm = page.getByRole('alertdialog', { name: 'Restore a backup' })
  await expect(confirm).toContainText('It holds 1 order and 0 serials.')
  await expect(confirm).not.toContainText('another PC')
  await page.screenshot({ path: 'test-results/settings-backups.png', fullPage: true })

  // Keeping the current data changes nothing.
  await confirm.getByRole('button', { name: 'Keep current data' }).click()
  await expect(confirm).toBeHidden()
  await panel
    .getByRole('row', { name: /Manual/ })
    .getByRole('button', { name: /Restore the backup/ })
    .click()
  await page.getByRole('button', { name: 'Restore this backup' }).click()

  // The window reloads with the restored data and says where the safety copy went.
  await expect(page.getByRole('region', { name: 'Backups' })).toContainText('Restored ce-serials_ST1_', {
    timeout: 15_000
  })
  await expect(page.getByRole('region', { name: 'Backups' }).getByRole('row', { name: /Safety copy/ })).toBeVisible()
  await expect(page.getByText('Capturing as Stores on Test PC')).toBeVisible()

  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('row', { name: /9101/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /9102/ })).toHaveCount(0)

  // The database works after the restore.
  await addOrder('9103')
  await page.reload()
  await expect(page.getByRole('row', { name: /9103/ })).toBeVisible()
})

test('checks the database on request', async () => {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Check the database now' }).click()
  await expect(page.getByText(/Passed, checked at \d{2}:\d{2}:\d{2}/)).toBeVisible()
})

test('opens a damaged database with writes blocked, and restores it from a backup file', async () => {
  test.setTimeout(120_000)
  const backup = readdirSync(backupDir).find((f) => f.endsWith('_manual.sqlite'))!
  await app.close()
  const database = join(userData, 'create-energy-serials.sqlite')
  for (const suffix of ['-wal', '-shm']) rmSync(`${database}${suffix}`, { force: true })
  writeFileSync(database, 'Overwritten by something else. '.repeat(200))

  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
  page = await app.firstWindow()
  await page.setViewportSize({ width: 1366, height: 768 })
  const problem = page.getByRole('alert').filter({ hasText: 'The database failed its check' })
  await expect(problem).toBeVisible()
  await expect(
    page.evaluate(() => (globalThis as Page$).ce.settings.update({ pcName: 'x', userName: 'x', pcCode: 'XX' }))
  ).rejects.toThrow(/nothing can be saved/)
  await page.screenshot({ path: 'test-results/database-damaged.png' })

  await problem.getByRole('link', { name: 'Restore from a backup in Settings' }).click()
  await app.evaluate(
    ({ dialog }, file) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] })
    },
    join(backupDir, backup)
  )
  await page.getByRole('button', { name: 'Restore from a file' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Restore a backup' })
  await expect(confirm).toContainText('It holds 1 order')
  await confirm.getByRole('button', { name: 'Restore this backup' }).click()

  await expect(page.getByRole('region', { name: 'Backups' })).toContainText('Restored ce-serials_ST1_', {
    timeout: 15_000
  })
  await expect(problem).toBeHidden()
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('row', { name: /9101/ })).toBeVisible()
})
