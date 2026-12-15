import { BrowserWindow } from 'electron'
import { hostDocument } from '../protocol'
import { footerTemplate } from './html'

const MM_PER_INCH = 25.4
const mm = (v: number) => v / MM_PER_INCH

/** Prints certificate HTML to an A4 PDF in a hidden window with no preload and no IPC. */
export async function renderPdf(html: string, footer: string): Promise<Buffer> {
  const doc = hostDocument(html, 'html')
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  })
  try {
    await win.loadURL(doc.url)
    // Wait for the embedded fonts, so the first page never prints in a fallback face.
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => document.fonts.size)')
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: footerTemplate(footer),
      margins: { top: mm(14), bottom: mm(16), left: mm(14), right: mm(14) }
    })
  } finally {
    win.destroy()
    doc.release()
  }
}

/** Shows a PDF in Chromium's own viewer, in a window over the app. Nothing is saved. */
export function showPdfPreview(parent: BrowserWindow | null, pdf: Buffer, title: string): void {
  const doc = hostDocument(pdf, 'pdf')
  const win = new BrowserWindow({
    parent: parent ?? undefined,
    width: 980,
    height: 1000,
    title,
    autoHideMenuBar: true,
    backgroundColor: '#F4F4F2',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true, spellcheck: false }
  })
  win.on('page-title-updated', (event) => event.preventDefault())
  win.on('closed', () => doc.release())
  void win.loadURL(doc.url)
}
