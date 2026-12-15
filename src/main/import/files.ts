import { createHash, randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type { ParsedOrder, PricelistParse } from '@shared/imports'
import { parseOrderLines } from './order-pdf'
import { readPdfTextIsolated as readPdfText } from './pdf-isolated'
import { PdfReadError, toLines } from './pdf-text'
import { parsePricelistPdf } from './pricelist-pdf'
import { parsePricelistRows, readCsv, readXlsx, SheetReadError } from './pricelist-sheet'

const MAX_FILE_BYTES = 50 * 1024 * 1024
const PENDING_MINUTES = 30

export interface ChosenFile {
  name: string
  sha256: string
}

/** A file read and parsed, waiting for the user to review it. The file itself is not kept. */
interface Pending<T> {
  file: ChosenFile
  parsed: T
  expires: number
}

/** Holds parsed imports between the review screen and Apply or Save, keyed by a one-time token. */
export class PendingImports<T> {
  private readonly items = new Map<string, Pending<T>>()

  add(file: ChosenFile, parsed: T): string {
    const now = Date.now()
    for (const [token, item] of this.items) if (item.expires < now) this.items.delete(token)
    const token = randomUUID()
    this.items.set(token, { file, parsed, expires: now + PENDING_MINUTES * 60_000 })
    return token
  }

  get(token: string): Pending<T> {
    const item = this.items.get(token)
    if (!item || item.expires < Date.now()) {
      this.items.delete(token)
      throw new Error('This import has expired. Choose the file again.')
    }
    return item
  }

  drop(token: string): void {
    this.items.delete(token)
  }
}

async function chooseFile(
  window: BrowserWindow | null,
  title: string,
  filters: Electron.FileFilter[]
): Promise<{ path: string; bytes: Uint8Array; file: ChosenFile } | null> {
  const options: Electron.OpenDialogOptions = { title, filters, properties: ['openFile'] }
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  const path = result.filePaths[0]
  if (result.canceled || !path) return null
  const size = (await stat(path)).size
  if (size > MAX_FILE_BYTES) throw new Error('This file is over 50 MB, which is too large for an import.')
  const bytes = new Uint8Array(await readFile(path))
  return { path, bytes, file: { name: basename(path), sha256: createHash('sha256').update(bytes).digest('hex') } }
}

function friendly(error: unknown): never {
  if (error instanceof PdfReadError || error instanceof SheetReadError) throw new Error(error.message)
  throw error
}

export async function choosePricelist(
  window: BrowserWindow | null
): Promise<{ file: ChosenFile; parsed: PricelistParse } | null> {
  const chosen = await chooseFile(window, 'Choose the Victron price list', [
    { name: 'Price list (PDF, Excel, CSV)', extensions: ['pdf', 'xlsx', 'csv'] }
  ])
  if (!chosen) return null
  const ext = extname(chosen.path).toLowerCase()
  try {
    let parsed: PricelistParse
    if (ext === '.pdf') parsed = parsePricelistPdf(await readPdfText(chosen.bytes), chosen.file.name)
    else if (ext === '.xlsx') parsed = parsePricelistRows(readXlsx(chosen.bytes), 'xlsx', chosen.file.name)
    else if (ext === '.csv') {
      parsed = parsePricelistRows(readCsv(new TextDecoder('utf-8').decode(chosen.bytes)), 'csv', chosen.file.name)
    } else throw new Error('Choose a PDF, .xlsx or .csv file.')
    return { file: chosen.file, parsed }
  } catch (error) {
    friendly(error)
  }
}

export async function chooseOrderPdf(
  window: BrowserWindow | null
): Promise<{ file: ChosenFile; parsed: ParsedOrder } | null> {
  const chosen = await chooseFile(window, 'Choose a PrestaShop order PDF', [{ name: 'PDF', extensions: ['pdf'] }])
  if (!chosen) return null
  try {
    const parsed = parseOrderLines(toLines(await readPdfText(chosen.bytes)))
    if (!parsed.psOrderId && parsed.lines.length === 0) {
      throw new Error(
        'This PDF does not look like a PrestaShop order page. Print the order page from the shop admin to PDF and try again.'
      )
    }
    return { file: chosen.file, parsed }
  } catch (error) {
    friendly(error)
  }
}
