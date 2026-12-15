/// <reference lib="dom" />
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Electron's security checklist, checked against the running app.

type Page$ = typeof globalThis & { ce: Window['ce'] }

let app: ElectronApplication
let page: Page
let userData: string

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] })
  page = await app.firstWindow()
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('the window runs isolated and sandboxed, with web security on', async () => {
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    // Present at run time; missing from Electron's type definitions.
    const wc = BrowserWindow.getAllWindows()[0]!.webContents as unknown as {
      getLastWebPreferences(): Record<string, unknown>
    }
    const p = wc.getLastWebPreferences()
    return {
      contextIsolation: p.contextIsolation,
      nodeIntegration: p.nodeIntegration,
      nodeIntegrationInWorker: p.nodeIntegrationInWorker,
      sandbox: p.sandbox,
      webSecurity: p.webSecurity,
      allowRunningInsecureContent: p.allowRunningInsecureContent,
      experimentalFeatures: p.experimentalFeatures,
      webviewTag: p.webviewTag
    }
  })
  expect(prefs).toEqual({
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    webviewTag: false
  })
})

test('serves the app with a strict content security policy', async () => {
  const csp = await page.evaluate(async () => (await fetch(location.href)).headers.get('content-security-policy'))
  expect(csp).toContain("default-src 'self'")
  expect(csp).not.toContain('unsafe-eval')
  expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/)
})

test('refuses inline scripts', async () => {
  // eval is refused too (no 'unsafe-eval' above), but code Playwright injects is exempt from that
  // rule, so it cannot be shown from here.
  const ran = await page.evaluate(() => {
    const s = document.createElement('script')
    s.textContent = 'window.__inlineRan = true'
    document.body.append(s)
    return (window as { __inlineRan?: boolean }).__inlineRan ?? false
  })
  expect(ran).toBe(false)
})

test('blocks new windows, navigation away and permission requests', async () => {
  expect(await page.evaluate(() => window.open('https://example.com/') === null)).toBe(true)
  await page.evaluate(() => {
    location.href = 'https://example.com/'
  })
  await page.waitForTimeout(500)
  expect(page.url()).toMatch(/^app:\/\/bundle\//)
  expect(app.windows()).toHaveLength(1)
  const geo = await page.evaluate(() => navigator.permissions.query({ name: 'geolocation' }).then((p) => p.state))
  expect(geo).toBe('denied')
})

test('checks every IPC payload in main', async () => {
  const error = await page.evaluate(() =>
    (globalThis as Page$).ce.orders.get('not-an-id').then(
      () => 'accepted',
      (e: Error) => e.message
    )
  )
  expect(error).not.toBe('accepted')
  const extra = await page.evaluate(() =>
    (globalThis as Page$).ce.backups.inspect('..\\..\\Windows\\System32\\config\\SAM').then(
      () => 'accepted',
      (e: Error) => e.message
    )
  )
  expect(extra).toBe('That is not a backup file name.')
})
