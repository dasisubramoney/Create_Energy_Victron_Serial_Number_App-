// Fonts and logo for documents, bundled into main as data URLs so a document never loads a file
// or anything else from outside. IBM Plex is under the SIL Open Font License (see assets/fonts).
import logo from '../../renderer/src/assets/create-energy-logo.png?inline'
import pulse from './images/pulse.png?inline'
import mono400 from '../../renderer/src/assets/fonts/ibm-plex-mono-latin-400-normal.woff2?inline'
import mono600 from '../../renderer/src/assets/fonts/ibm-plex-mono-latin-600-normal.woff2?inline'
import monoExt400 from '../../renderer/src/assets/fonts/ibm-plex-mono-latin-ext-400-normal.woff2?inline'
import monoExt600 from '../../renderer/src/assets/fonts/ibm-plex-mono-latin-ext-600-normal.woff2?inline'
import sans400 from '../../renderer/src/assets/fonts/ibm-plex-sans-latin-400-normal.woff2?inline'
import sans600 from '../../renderer/src/assets/fonts/ibm-plex-sans-latin-600-normal.woff2?inline'
import sans700 from '../../renderer/src/assets/fonts/ibm-plex-sans-latin-700-normal.woff2?inline'
import sansExt400 from '../../renderer/src/assets/fonts/ibm-plex-sans-latin-ext-400-normal.woff2?inline'
import sansExt600 from '../../renderer/src/assets/fonts/ibm-plex-sans-latin-ext-600-normal.woff2?inline'
import sansExt700 from '../../renderer/src/assets/fonts/ibm-plex-sans-latin-ext-700-normal.woff2?inline'

const LATIN =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'
const LATIN_EXT =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF'

const faces: [family: string, weight: number, latin: string, ext: string][] = [
  ['IBM Plex Sans', 400, sans400, sansExt400],
  ['IBM Plex Sans', 600, sans600, sansExt600],
  ['IBM Plex Sans', 700, sans700, sansExt700],
  ['IBM Plex Mono', 400, mono400, monoExt400],
  ['IBM Plex Mono', 600, mono600, monoExt600]
]

export const FONT_FACES_CSS = faces
  .flatMap(([family, weight, latin, ext]) => [
    `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(${ext}) format('woff2');unicode-range:${LATIN_EXT}}`,
    `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(${latin}) format('woff2');unicode-range:${LATIN}}`
  ])
  .join('\n')

/**
 * IBM Plex Sans regular, Latin only, for the PDF page footer. Chromium draws the footer as a separate
 * page that does not see the certificate's fonts, so it needs its own copy.
 */
export const FOOTER_FONT_CSS = `@font-face{font-family:'IBM Plex Sans';font-weight:400;font-style:normal;src:url(${sans400}) format('woff2')}`

export const LOGO_DATA_URL: string = logo

/** The logo as PNG bytes, for the Word document. */
export function logoPng(): Buffer {
  return Buffer.from(LOGO_DATA_URL.slice(LOGO_DATA_URL.indexOf(',') + 1), 'base64')
}

export const LOGO_SIZE = { width: 282, height: 102 }

/** The letterhead pulse line as PNG bytes, for the Word document. 2752 x 64 px: 182 x 4 mm at four times screen resolution. */
export function pulsePng(): Buffer {
  return Buffer.from(pulse.slice(pulse.indexOf(',') + 1), 'base64')
}
