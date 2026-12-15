import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import type { ExportFormat, ExportRecord, ExportResult } from '@shared/documents'
import { formatDisplayTime } from '@shared/time'
import { Notice, StatusChip, statusText } from '../components/Status'
import { errorText, useLoad } from '../lib/load'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const FORMATS: { value: ExportFormat; label: string; help: string }[] = [
  { value: 'pdf', label: 'Certificate, PDF', help: 'For the customer. Gets a certificate number.' },
  { value: 'docx', label: 'Certificate, Word', help: 'Same content as the PDF, editable. Gets its own number.' },
  { value: 'csv', label: 'Serial list, CSV', help: 'Every serial in a row, voided ones marked. No number.' },
  { value: 'xlsx', label: 'Serial list, Excel', help: 'As the CSV, as an Excel workbook.' }
]

const FORMAT_NAME: Record<ExportFormat, string> = {
  pdf: 'Certificate PDF',
  docx: 'Certificate Word',
  csv: 'Serial list CSV',
  xlsx: 'Serial list Excel'
}

function listNumbers(n: number[]): string {
  if (n.length === 1) return `Batch ${n[0]} is`
  return `Batches ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]} are`
}

export function ExportPage() {
  const { orderId = '' } = useParams()
  const load = useCallback(() => window.ce.exports.screen(orderId), [orderId])
  const screen = useLoad(load)
  // ?batch=<id>: opened from a finished batch, so that batch is chosen.
  const [search] = useSearchParams()
  const [batchId, setBatchId] = useState<string | null>(() => search.get('batch'))
  const [format, setFormat] = useState<ExportFormat>('pdf')
  const [busy, setBusy] = useState<'preview' | 'export' | null>(null)
  const [result, setResult] = useState<ExportResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const data = screen.data
  // A batch from the link that is not on the order, or still open, falls back to the full order.
  if (
    data &&
    batchId !== null &&
    !data.batches.some((b) => b.id === batchId && (b.finishedAt || b.lockedAt) && b.serialCount + b.countedCount > 0)
  ) {
    setBatchId(null)
  }
  const certificate = format === 'pdf' || format === 'docx'
  const chosenBatch = data?.batches.find((b) => b.id === batchId) ?? null
  const scopeProblem = batchId === null ? (data?.problem ?? null) : null

  const run = useCallback(
    async (kind: 'preview' | 'export') => {
      if (busy) return
      setError(null)
      setBusy(kind)
      try {
        if (kind === 'preview') {
          await window.ce.exports.preview({ orderId, batchId, format })
        } else {
          setResult(await window.ce.exports.save({ orderId, batchId, format }))
          screen.reload()
        }
      } catch (e) {
        setError(errorText(e))
      } finally {
        setBusy(null)
      }
    },
    [batchId, busy, format, orderId, screen]
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault()
        void run('export')
      } else if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'p' && certificate) {
        e.preventDefault()
        void run('preview')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [certificate, run])

  if (!data) return screen.error ? <Notice tone="problem">{screen.error}</Notice> : null
  const order = data.order

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <div className="caps">Export</div>
          <h1 className="font-mono text-title font-semibold">
            {order.psOrderId ?? order.psReference ?? 'Manual order'}
          </h1>
        </div>
        <div className="mb-1">
          <StatusChip status={order.status}>{statusText(order)}</StatusChip>
        </div>
        <div className="ml-auto flex gap-2">
          <Link to={`/orders/${order.id}`} className="btn btn-secondary no-underline">
            Back to order
          </Link>
          <Link to={`/serialise/${order.id}`} className="btn btn-secondary no-underline">
            Serialise
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
        <fieldset className="border border-rule bg-surface p-4">
          <legend className="caps px-1">What to export</legend>
          <label className="flex items-start gap-2 border-b border-rule-inner py-2">
            <input type="radio" name="scope" checked={batchId === null} onChange={() => setBatchId(null)} />
            <span>
              <b className="font-semibold">Full order</b>
              <span className="block text-muted">
                {order.done} of {plural(order.units, 'unit', 'units')} captured in{' '}
                {plural(data.batches.filter((b) => b.serialCount + b.countedCount > 0).length, 'batch', 'batches')},{' '}
                {order.outstanding} outstanding
              </span>
            </span>
          </label>
          {data.batches.map((b) => {
            const open = !b.finishedAt && !b.lockedAt
            return (
              <label
                key={b.id}
                className={`flex items-start gap-2 border-b border-rule-inner py-2 last:border-b-0 ${open ? 'text-muted' : ''}`}
              >
                <input
                  type="radio"
                  name="scope"
                  disabled={open || b.serialCount + b.countedCount === 0}
                  checked={batchId === b.id}
                  onChange={() => setBatchId(b.id)}
                />
                <span>
                  <b className="font-semibold">Batch {b.batchNumber}</b>
                  <span className="block text-muted">
                    {formatDisplayTime(b.serialisedAt)}, {plural(b.serialCount, 'serial', 'serials')}
                    {b.countedCount > 0 ? `, ${b.countedCount} without serial` : ''}
                    {b.stockRef ? `, stock ref ${b.stockRef}` : ''},{' '}
                    {b.lockedAt ? 'locked' : open ? 'still open: finish it first' : 'finished'}
                  </span>
                </span>
              </label>
            )
          })}
        </fieldset>

        <fieldset className="border border-rule bg-surface p-4">
          <legend className="caps px-1">Format</legend>
          {FORMATS.map((f) => (
            <label key={f.value} className="flex items-start gap-2 border-b border-rule-inner py-2 last:border-b-0">
              <input type="radio" name="format" checked={format === f.value} onChange={() => setFormat(f.value)} />
              <span>
                <b className="font-semibold">{f.label}</b>
                <span className="block text-muted">{f.help}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </div>

      <section className="flex flex-col gap-2 border border-rule bg-surface p-4">
        <dl className="grid grid-cols-[180px_1fr] gap-y-1">
          <dt className="text-muted">Saved to</dt>
          <dd className="font-mono break-all">{data.exportFolder}</dd>
          {certificate && (
            <>
              <dt className="text-muted">Certificate number</dt>
              <dd className="font-mono">{data.nextDocNumber ?? 'Set a PC code in Settings'}</dd>
            </>
          )}
        </dl>
        {certificate && (
          <p className="max-w-[80ch] text-muted">
            Exporting a certificate locks {chosenBatch ? `batch ${chosenBatch.batchNumber}` : 'every batch on it'}.
            After that, a wrong serial is corrected by voiding it with a reason on the order page.
          </p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {certificate && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy !== null || scopeProblem !== null}
              onClick={() => void run('preview')}
            >
              {busy === 'preview' ? 'Making the preview' : 'Preview'} <span className="key">Ctrl+P</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null || scopeProblem !== null}
            onClick={() => void run('export')}
          >
            {busy === 'export' ? 'Exporting' : `Export ${FORMAT_NAME[format]}`} <span className="key">Ctrl+Enter</span>
          </button>
        </div>
      </section>

      {scopeProblem && <Notice tone="warning">{scopeProblem}</Notice>}
      {error && <Notice tone="problem">{error}</Notice>}
      {result && (
        <Notice tone="complete">
          <b className="font-bold">
            {result.record.docNumber
              ? `Exported ${result.record.docNumber}`
              : `Exported the serial list as ${result.record.format === 'csv' ? 'CSV' : 'Excel'}`}
          </b>
          <div className="text-ink">
            <span className="font-mono break-all">{result.filePath}</span>
            {result.lockedBatches.length > 0 && <> {listNumbers(result.lockedBatches)} now locked.</>}
          </div>
          <div className="mt-2 flex gap-2">
            <FileButtons record={result.record} onError={setError} />
          </div>
        </Notice>
      )}

      <section className="border border-rule bg-surface">
        <h2 className="border-b border-rule px-4 py-2 text-base font-bold">Export history</h2>
        {data.history.length === 0 ? (
          <p className="px-4 py-3 text-muted">Nothing exported from this order yet.</p>
        ) : (
          <table className="ledger">
            <thead>
              <tr>
                <th>Exported</th>
                <th>Number</th>
                <th>Document</th>
                <th>Covers</th>
                <th>By</th>
                <th>File</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((r) => (
                <tr key={r.id}>
                  <td>{formatDisplayTime(r.exportedAt)}</td>
                  <td className="font-mono">{r.docNumber}</td>
                  <td>{FORMAT_NAME[r.format]}</td>
                  <td>{r.batchNumber === null ? 'Full order' : `Batch ${r.batchNumber}`}</td>
                  <td>{r.exportedBy}</td>
                  <td className="font-mono text-sm break-all">{r.fileName}</td>
                  <td>
                    <div className="flex gap-2">
                      <FileButtons record={r} onError={setError} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}

function FileButtons({ record, onError }: { record: ExportRecord; onError: (text: string) => void }) {
  return (
    <>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => window.ce.exports.open(record.id).catch((e: unknown) => onError(errorText(e)))}
      >
        Open
      </button>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => window.ce.exports.showInFolder(record.id).catch((e: unknown) => onError(errorText(e)))}
      >
        Show in folder
      </button>
    </>
  )
}
