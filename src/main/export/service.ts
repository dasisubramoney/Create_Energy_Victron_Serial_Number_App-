import { app } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { docTypeOf, type CompanySettings, type ExportFormat, type ExportResult } from '@shared/documents'
import { buildCertificate, buildSerialList, recordExport, type ExportScope } from '../data/certificate'
import type { DataContext } from '../data/context'
import { nextDocumentNumber } from '../data/documents'
import { getOrderDetail } from '../data/queries'
import { certificateDocx } from './docx'
import { certificateHtml } from './html'
import { footerText } from './content'
import { renderPdf } from './pdf'
import { exportFileName } from './naming'
import { toCsv, toXlsx } from './sheet'

export function defaultExportFolder(): string {
  return join(app.getPath('documents'), 'Create Energy Serials')
}

function uniquePath(folder: string, name: string): string {
  const dot = name.lastIndexOf('.')
  const stem = name.slice(0, dot)
  const ext = name.slice(dot)
  let candidate = join(folder, name)
  for (let n = 2; existsSync(candidate); n++) candidate = join(folder, `${stem}_${n}${ext}`)
  return candidate
}

// Exports run one at a time, so two can never take the same certificate number.
let queue: Promise<unknown> = Promise.resolve()
function serially<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job)
  queue = next.catch(() => undefined)
  return next
}

async function renderBytes(
  ctx: DataContext,
  scope: ExportScope,
  format: ExportFormat,
  company: CompanySettings,
  docNumber: string | null
) {
  if (docTypeOf(format) === 'certificate') {
    const data = buildCertificate(ctx, scope, company, docNumber)
    return format === 'pdf' ? renderPdf(certificateHtml(data), footerText(data)) : certificateDocx(data)
  }
  const sheet = buildSerialList(ctx, scope)
  return format === 'csv' ? toCsv(sheet) : toXlsx(sheet)
}

/** The certificate as a PDF with "Preview, not issued" in place of a number. Nothing is saved. */
export function previewCertificate(ctx: DataContext, scope: ExportScope, company: CompanySettings): Promise<Buffer> {
  return serially(async () => {
    const data = buildCertificate(ctx, scope, company, null)
    return renderPdf(certificateHtml(data), footerText(data))
  })
}

/**
 * Writes the file to the export folder (to a .part file first, renamed when complete), then
 * records it. If recording fails, the file is removed again, so history and folder agree.
 */
export function exportDocument(
  ctx: DataContext,
  scope: ExportScope,
  format: ExportFormat,
  company: CompanySettings,
  pcCode: string
): Promise<ExportResult> {
  return serially(async () => {
    const detail = getOrderDetail(ctx, scope.orderId)
    const docNumber = docTypeOf(format) === 'certificate' ? nextDocumentNumber(ctx, pcCode) : ''
    const bytes = await renderBytes(ctx, scope, format, company, docNumber || null)

    const folder = company.exportFolder || defaultExportFolder()
    await mkdir(folder, { recursive: true })
    const batchNumber = scope.batchId
      ? (detail?.batches.find((b) => b.id === scope.batchId)?.batchNumber ?? null)
      : null
    const name = exportFileName(
      detail?.order ?? { psOrderId: null, psReference: null },
      detail?.customer?.company ?? null,
      batchNumber,
      ctx.now(),
      format
    )
    const filePath = uniquePath(folder, name)
    const part = `${filePath}.part`
    await writeFile(part, bytes)
    await rename(part, filePath)
    try {
      const { record, lockedBatches } = recordExport(ctx, scope, format, docNumber, filePath)
      return { record, filePath, lockedBatches }
    } catch (error) {
      await rm(filePath, { force: true })
      throw error
    }
  })
}
