// WCAG 2.2 contrast ratios for the colour pairs the app actually uses.

export type PairKind = 'text' | 'ui' | 'decorative'

export interface ColourPair {
  fg: string
  bg: string
  kind: PairKind
  use: string
}

/** Minimum ratio per kind: 4.5:1 for body text, 3:1 for borders, focus and icons. */
export const REQUIRED: Record<PairKind, number> = { text: 4.5, ui: 3, decorative: 0 }

export const PAIRS: ColourPair[] = [
  { fg: 'ink', bg: 'surface', kind: 'text', use: 'Body text, table text' },
  { fg: 'ink', bg: 'ground', kind: 'text', use: 'Page headings on the ground' },
  { fg: 'muted', bg: 'surface', kind: 'text', use: 'Labels, column heads, secondary text' },
  { fg: 'muted', bg: 'ground', kind: 'text', use: 'Secondary text on the ground' },
  { fg: 'ink', bg: 'line-active', kind: 'text', use: 'Text on the line being scanned to' },
  { fg: 'complete', bg: 'line-active', kind: 'text', use: '"Scanning to this line" note' },
  { fg: 'ink', bg: 'field-fill', kind: 'text', use: 'Scan field text' },
  { fg: 'surface', bg: 'ink', kind: 'text', use: 'Primary button label' },
  { fg: 'lime', bg: 'ink', kind: 'text', use: 'Key hint on a primary button (F10)' },
  { fg: 'outstanding', bg: 'outstanding-tint', kind: 'text', use: 'Outstanding badge' },
  { fg: 'outstanding', bg: 'surface', kind: 'text', use: 'Outstanding count in a table' },
  { fg: 'complete', bg: 'complete-tint', kind: 'text', use: 'Accepted banner, Complete badge' },
  { fg: 'complete', bg: 'surface', kind: 'text', use: 'Complete status in a table' },
  { fg: 'problem', bg: 'problem-tint', kind: 'text', use: 'Duplicate and error banners' },
  { fg: 'problem', bg: 'surface', kind: 'text', use: 'Field error text' },
  { fg: 'warning', bg: 'warning-tint', kind: 'text', use: 'Wrong barcode and format warnings' },
  { fg: 'ink', bg: 'complete-tint', kind: 'text', use: 'Detail line in the Accepted banner' },
  { fg: 'ink', bg: 'problem-tint', kind: 'text', use: 'Detail line in a rejected-scan banner' },
  { fg: 'ink', bg: 'warning-tint', kind: 'text', use: 'Detail line in a warning banner' },
  { fg: 'field', bg: 'surface', kind: 'ui', use: 'Input border' },
  { fg: 'ink', bg: 'surface', kind: 'ui', use: 'Focus outline, scan field border' },
  { fg: 'ink', bg: 'ground', kind: 'ui', use: 'Focus outline on the ground' },
  {
    fg: 'lime',
    bg: 'surface',
    kind: 'decorative',
    use: 'Nav underline, pulse line, scan field focus ring (state also shown by text weight or the field border)'
  }
]

function channel(value: number): number {
  const c = value / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) throw new Error(`Not a 6-digit hex colour: ${hex}`)
  const n = parseInt(m[1]!, 16)
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Reads `--color-name: #hex;` declarations out of theme.css. */
export function readThemeColours(css: string): Record<string, string> {
  const colours: Record<string, string> = {}
  for (const m of css.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    colours[m[1]!] = m[2]!.toUpperCase()
  }
  return colours
}

export interface PairResult extends ColourPair {
  fgHex: string
  bgHex: string
  ratio: number
  passes: boolean
}

export function evaluatePairs(colours: Record<string, string>, pairs: ColourPair[] = PAIRS): PairResult[] {
  return pairs.map((p) => {
    const fgHex = colours[p.fg]
    const bgHex = colours[p.bg]
    if (!fgHex || !bgHex) throw new Error(`Unknown colour token in pair ${p.fg} on ${p.bg}`)
    const ratio = contrastRatio(fgHex, bgHex)
    return { ...p, fgHex, bgHex, ratio, passes: ratio >= REQUIRED[p.kind] }
  })
}
