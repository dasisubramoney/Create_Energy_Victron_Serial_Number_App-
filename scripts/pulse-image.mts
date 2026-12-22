// Draws the letterhead pulse line to src/main/export/images/pulse.png for the Word certificate,
// from the same markup the PDF uses. Run with `npm run pulse-image` after changing src/main/export/pulse.ts.
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { PULSE_CSS, PULSE_HEIGHT_MM, PULSE_HTML, PULSE_WIDTH_MM } from '../src/main/export/pulse.ts'

const out = fileURLToPath(new URL('../src/main/export/images/pulse.png', import.meta.url))
// Microsoft Edge, which every Windows PC has, so no browser download is needed.
const browser = await chromium.launch({ channel: 'msedge' })
// Four times screen resolution, so the line stays sharp when Word prints it.
const page = await browser.newPage({ deviceScaleFactor: 4 })
await page.setContent(
  `<style>html,body{margin:0;background:transparent}${PULSE_CSS}</style><div id="p" style="width:${PULSE_WIDTH_MM}mm">${PULSE_HTML}</div>`
)
await page.locator('#p').screenshot({ path: out, omitBackground: true })
await browser.close()
process.stdout.write(`Wrote ${PULSE_WIDTH_MM} x ${PULSE_HEIGHT_MM} mm pulse line to ${out}\n`)
