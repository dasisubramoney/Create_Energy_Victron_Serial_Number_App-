// Prints the contrast table used in DESIGN.md. Run with `npm run contrast`.
import { readFileSync } from 'node:fs'
import { evaluatePairs, readThemeColours, REQUIRED } from '../src/shared/contrast.ts'

const css = readFileSync(new URL('../src/renderer/src/styles/theme.css', import.meta.url), 'utf8')
const results = evaluatePairs(readThemeColours(css))

const print = (line: string) => process.stdout.write(`${line}\n`)

print('| Foreground | Background | Ratio | Needs | Result | Used for |')
print('| --- | --- | ---: | ---: | --- | --- |')
for (const r of results) {
  const needs = REQUIRED[r.kind] === 0 ? 'n/a' : `${REQUIRED[r.kind]}:1`
  const result = r.kind === 'decorative' ? 'Decorative' : r.passes ? 'Pass' : 'FAIL'
  print(
    `| ${r.fg} \`${r.fgHex}\` | ${r.bg} \`${r.bgHex}\` | ${r.ratio.toFixed(2)}:1 | ${needs} | ${result} | ${r.use} |`
  )
}

if (results.some((r) => !r.passes)) process.exitCode = 1
