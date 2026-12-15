import type { ExportFormat } from '@shared/documents'
import { toDateInput } from '@shared/time'

/** Text safe in a Windows file name: no reserved characters, spaces as hyphens, kept short. */
export function fileNamePart(text: string, max = 50): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[()[\]{}'`,;]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, max)
}

/** <OrderID>_<Customer>_serials[_batchN]_<YYYY-MM-DD>.<ext> */
export function exportFileName(
  order: { psOrderId: string | null; psReference: string | null },
  customer: string | null,
  batchNumber: number | null,
  nowIso: string,
  format: ExportFormat
): string {
  const parts = [
    fileNamePart(order.psOrderId ?? order.psReference ?? 'manual-order', 20) || 'order',
    customer ? fileNamePart(customer) : '',
    batchNumber === null ? 'serials' : `serials_batch${batchNumber}`,
    toDateInput(nowIso)
  ].filter(Boolean)
  return `${parts.join('_')}.${format}`
}
