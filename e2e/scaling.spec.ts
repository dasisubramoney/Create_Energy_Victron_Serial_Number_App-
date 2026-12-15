import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Windows display scaling: the window's CSS size is the screen size divided by the scale, less the
// taskbar and title bar. Each screen must fit its width with no sideways scrolling. Invented order only.

type Page$ = typeof globalThis & { ce: Window['ce'] }

/** Screen size, Windows scale, and the CSS viewport a maximised window gets (taskbar 48 px, title bar 32 px, scaled). */
const SETUPS = [
  { screen: '1366x768', scale: 1, width: 1366, height: 688 },
  { screen: '1920x1080', scale: 1.25, width: 1536, height: 800 },
  { screen: '1920x1080', scale: 1.5, width: 1280, height: 666 },
  { screen: '1366x768', scale: 1.25, width: 1093, height: 550 },
  // The smallest the window can be made (minWidth and minHeight in main).
  { screen: 'window-minimum', scale: 1, width: 1024, height: 640 }
] as const

const SCREENS = ['orders', 'order', 'serialise', 'export', 'settings', 'products'] as const

for (const setup of SETUPS) {
  test.describe(`${setup.screen} at ${setup.scale * 100}%`, () => {
    let app: ElectronApplication
    let page: Page
    let userData: string
    let orderId: string

    test.beforeAll(async () => {
      userData = mkdtempSync(join(tmpdir(), 'ce-serials-e2e-'))
      app = await electron.launch({
        args: ['.', `--user-data-dir=${userData}`, `--force-device-scale-factor=${setup.scale}`]
      })
      page = await app.firstWindow()
      await page.setViewportSize({ width: setup.width, height: setup.height })
      await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeVisible()
      orderId = await page.evaluate(async () => {
        const ce = (globalThis as Page$).ce
        await ce.settings.update({ pcName: 'Test PC', userName: 'Stores', pcCode: 'ST1' })
        const detail = await ce.orders.save({
          orderId: null,
          header: { psOrderId: '9401', psReference: 'TESTREFSC', orderDate: '2026-12-15T00:00:00+02:00' },
          customer: { company: 'Example Solar Installations and Maintenance (Pty) Ltd' },
          lines: [
            { lineId: null, reference: 'SCC075015060R', description: 'SmartSolar MPPT 75/15', qtyOrdered: 4 },
            {
              lineId: null,
              reference: 'PMP122305102',
              description: 'MultiPlus-II 12/3000/120-32 230V Inverter/Charger',
              qtyOrdered: 2
            },
            { lineId: null, reference: 'ASS030530200', description: 'Battery cable 2m', qtyOrdered: 2 }
          ]
        })
        const { view } = await ce.serialise.startBatch(detail.order.id)
        const batchId = view.openBatch!.id
        await ce.serialise.scan({ batchId, lineId: detail.lines[0]!.lineId, code: 'HQ2451D0001', method: 'scan' })
        return detail.order.id
      })
      // The header read the settings before the name was saved.
      await page.reload()
    })

    test.afterAll(async () => {
      test.setTimeout(120_000)
      await app?.close()
      rmSync(userData, { recursive: true, force: true })
    })

    test('every screen fits the width', async () => {
      const routes: Record<(typeof SCREENS)[number], { hash: string; ready: () => Promise<void> }> = {
        orders: {
          hash: '#/orders',
          ready: () => expect(page.getByRole('row', { name: /9401/ })).toBeVisible()
        },
        order: {
          hash: `#/orders/${orderId}`,
          ready: () => expect(page.getByLabel('Line 3 quantity')).toBeVisible()
        },
        serialise: {
          hash: `#/serialise/${orderId}`,
          ready: async () => {
            await expect(page.getByRole('row', { name: /SCC075015060R/ })).toBeVisible()
            // The scan field is the one thing that must always be on screen while a batch is open.
            await expect(page.locator('#scan')).toBeInViewport()
          }
        },
        export: {
          hash: `#/orders/${orderId}/export`,
          ready: () => expect(page.getByText('What to export')).toBeVisible()
        },
        settings: {
          hash: '#/settings',
          ready: () => expect(page.getByRole('region', { name: 'Backups' })).toBeVisible()
        },
        products: {
          hash: '#/products',
          ready: () => expect(page.getByRole('heading', { name: 'Products', level: 1 })).toBeVisible()
        }
      }
      const tag = `${setup.screen}-${setup.scale * 100}`
      // The order was saved while Orders was showing: leave the screen so it loads again on return.
      await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Products' }).click()
      for (const name of SCREENS) {
        await page.evaluate((hash) => {
          location.hash = hash
        }, routes[name].hash)
        await routes[name].ready()
        const overflow = await page.evaluate(() => {
          const root = document.documentElement
          const wide = Array.from(document.querySelectorAll<HTMLElement>('main *'))
            .filter((el) => el.getBoundingClientRect().right > root.clientWidth + 1)
            .filter((el) => getComputedStyle(el).position !== 'fixed')
            .slice(0, 3)
            .map((el) => `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 80))
          // A panel that scrolls sideways hides columns just as an overflowing page does.
          const scrolls = Array.from(document.querySelectorAll<HTMLElement>('main *'))
            .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1)
            .map((el) => `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 80))
          // On Serialise the lines table and the scan panel must not cover each other.
          const table = document.querySelector('main table')?.closest('section')?.getBoundingClientRect()
          const aside = document.querySelector('main aside')?.getBoundingClientRect()
          const overlap =
            !!table &&
            !!aside &&
            table.left < aside.right &&
            aside.left < table.right &&
            table.top < aside.bottom &&
            aside.top < table.bottom
          return { page: root.scrollWidth - root.clientWidth, wide, scrolls, overlap }
        })
        await page.screenshot({ path: `test-results/scaling-${tag}-${name}.png` })
        expect(overflow, `${name} at ${tag}`).toEqual({ page: 0, wide: [], scrolls: [], overlap: false })
      }
    })
  })
}
