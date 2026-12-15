import { DISPLAY_TIME_ZONE } from '@shared/time'
import { PC_CODE_PATTERN } from '@shared/schemas/settings'
import { DomainError, type DataContext } from './context'

const yearFormat = new Intl.DateTimeFormat('en-GB', { timeZone: DISPLAY_TIME_ZONE, year: 'numeric' })

/**
 * Certificate numbers: SC-<PC code>-<year>-<NNNN>, e.g. SC-ST1-2026-0001. The PC code keeps
 * numbers from different PCs apart. The sequence restarts each year (South African time) and
 * is worked out from the export history, so it is never stored twice.
 */
export function nextDocumentNumber(ctx: DataContext, pcCode: string): string {
  if (!PC_CODE_PATTERN.test(pcCode)) {
    throw new DomainError('no-pc-code', 'Set a PC code in Settings before exporting a certificate.')
  }
  const year = yearFormat.format(new Date(ctx.now()))
  const prefix = `SC-${pcCode}-${year}-`
  const row = ctx.db
    .prepare(
      `SELECT MAX(CAST(substr(doc_number, ?) AS INTEGER)) AS last FROM document_exports
       WHERE doc_number LIKE ? || '%'`
    )
    .get(prefix.length + 1, prefix) as { last: number | null }
  const next = (row.last ?? 0) + 1
  return `${prefix}${String(next).padStart(4, '0')}`
}
