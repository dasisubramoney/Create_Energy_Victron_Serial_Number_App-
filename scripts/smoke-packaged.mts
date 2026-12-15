/// <reference lib="dom" />
// Smoke test of the packaged app in dist/win-unpacked, after `npm run dist`.
// Starts the real .exe with a throwaway profile, times the start until the Orders screen shows,
// and checks the window is locked down. Run: npm run smoke:packaged
//
// Playwright cannot attach to the main process of the packaged app: the Node inspect fuse is off.
// It attaches to the window through Chromium's debugging port instead, on this PC only.
import { chromium } from '@playwright/test'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const exe = resolve('dist/win-unpacked/Create Energy Serials.exe')
const RUNS = 3
const PORT = 9333

async function connect(deadline: number) {
  for (;;) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise((r) => setTimeout(r, 50))
    }
  }
}

const times: number[] = []
for (let run = 1; run <= RUNS; run++) {
  const profile = mkdtempSync(join(tmpdir(), 'ce-serials-smoke-'))
  const started = Date.now()
  const child = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`], { stdio: 'ignore' })
  try {
    const browser = await connect(started + 20_000)
    let page = browser.contexts()[0]?.pages()[0]
    while (!page) {
      await new Promise((r) => setTimeout(r, 50))
      page = browser.contexts()[0]?.pages()[0]
    }
    await page.getByRole('heading', { name: 'Orders', level: 1 }).waitFor({ timeout: 20_000 })
    const ms = Date.now() - started
    times.push(ms)

    const checks = await page.evaluate(async () => ({
      url: location.href,
      node: typeof (globalThis as { require?: unknown }).require,
      process: typeof (globalThis as { process?: unknown }).process,
      api: Object.keys((globalThis as unknown as { ce: object }).ce).length,
      network: await fetch('https://example.com/').then(
        () => 'loaded',
        () => 'blocked'
      ),
      popup:
        (globalThis as unknown as { open: (url: string) => unknown }).open('https://example.com/') === null
          ? 'blocked'
          : 'opened'
    }))
    process.stdout.write(`run ${run}: Orders screen after ${ms} ms ${JSON.stringify(checks)}\n`)
    if (checks.node !== 'undefined' || checks.process !== 'undefined' || checks.network !== 'blocked') {
      throw new Error('The packaged window is not locked down.')
    }
    await browser.close()
  } finally {
    // End the whole process tree: Chromium's child processes keep the profile folder open otherwise.
    if (child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    await new Promise((r) => setTimeout(r, 1500))
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    } catch {
      // Straight after a build, virus scanning can hold the new profile files for a while.
      process.stdout.write(`Could not remove ${profile} yet; delete it later.\n`)
    }
  }
}
process.stdout.write(`Cold start, packaged: ${times.join(' ms, ')} ms (target under 3000 ms)\n`)
