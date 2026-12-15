import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

/** One run of text on a PDF page, with its position in PDF points (origin bottom left). */
export interface PdfTextItem {
  page: number
  x: number
  y: number
  height: number
  text: string
  /** The PDF ends a line after this item. */
  endOfLine: boolean
}

export interface PdfText {
  pages: number
  items: PdfTextItem[]
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')

let loaded: Promise<PdfJs> | null = null

function loadPdfJs(): Promise<PdfJs> {
  loaded ??= import('pdfjs-dist/legacy/build/pdf.mjs')
  return loaded
}

function packageDir(): string {
  const require = createRequire(__filename)
  return dirname(require.resolve('pdfjs-dist/package.json'))
}

/** Raised when the file is not a PDF the importer can read. The message is shown to the user. */
export class PdfReadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PdfReadError'
  }
}

/**
 * Reads every text item from a PDF. Runs in the main process with no network access: the file bytes
 * are passed in, and font tables come from the installed pdfjs-dist package.
 */
export async function readPdfText(bytes: Uint8Array): Promise<PdfText> {
  const pdfjs = await loadPdfJs()
  const base = packageDir()
  const task = pdfjs.getDocument({
    // pdfjs takes ownership of the buffer it is given, so pass a copy.
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
    verbosity: 0,
    cMapUrl: join(base, 'cmaps') + '/',
    cMapPacked: true,
    standardFontDataUrl: join(base, 'standard_fonts') + '/'
  })
  let doc: Awaited<typeof task.promise>
  try {
    doc = await task.promise
  } catch (error) {
    await task.destroy()
    const name = (error as { name?: string }).name
    if (name === 'PasswordException')
      throw new PdfReadError('This PDF is password protected. Save it without a password and try again.')
    throw new PdfReadError('This file could not be read as a PDF. Check that it is the right file and try again.')
  }
  try {
    const items: PdfTextItem[] = []
    for (let page = 1; page <= doc.numPages; page++) {
      const content = await (await doc.getPage(page)).getTextContent()
      for (const item of content.items) {
        if (!('str' in item)) continue
        items.push({
          page,
          x: item.transform[4],
          y: item.transform[5],
          height: item.height,
          text: item.str,
          endOfLine: item.hasEOL
        })
      }
    }
    return { pages: doc.numPages, items }
  } finally {
    await task.destroy()
  }
}

/** Joins items into lines the way the PDF breaks them. Empty lines are kept. */
export function toLines(text: PdfText): string[] {
  const lines: string[] = []
  let current = ''
  let page = 1
  for (const item of text.items) {
    if (item.page !== page) {
      if (current) lines.push(current)
      current = ''
      page = item.page
    }
    current += item.text
    if (item.endOfLine) {
      lines.push(current)
      current = ''
    }
  }
  if (current) lines.push(current)
  return lines
}
