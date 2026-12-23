// Prints docs/user-guide.html to docs/user-guide.pdf, one A4 page. Run with `npm run user-guide`
// after changing the guide. Uses Microsoft Edge, which every Windows PC has.
import { chromium } from '@playwright/test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const html = fileURLToPath(new URL('../docs/user-guide.html', import.meta.url))
const pdf = fileURLToPath(new URL('../docs/user-guide.pdf', import.meta.url))

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage()
await page.goto(pathToFileURL(html).href)
await page.evaluate(() => document.fonts.ready)
await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true })
await browser.close()
process.stdout.write(`Wrote ${pdf}\n`)
