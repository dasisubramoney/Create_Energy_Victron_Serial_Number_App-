import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router'
import type { LineProgress } from '@shared/domain'
import { formatDisplayTime } from '@shared/time'
import { errorText, useLoad } from '../lib/load'
import { Notice } from './Status'

/** One row of a batch: a serial, or units counted without serial numbers. */
interface Entry {
  id: string
  kind: 'serial' | 'count'
  label: string
  lineId: string
  at: string
  entry: string
  voidedAt: string | null
  voidReason: string | null
}

/** Batches with their serials and counts. Voided rows stay listed, struck through, with the reason. */
export function OrderHistory({
  orderId,
  lines,
  version,
  onChanged
}: {
  orderId: string
  lines: LineProgress[]
  /** Changes whenever the order is saved, so the history reloads with it. */
  version: unknown
  onChanged: () => void
}) {
  const load = useCallback(() => {
    void version
    return window.ce.orders.history(orderId)
  }, [orderId, version])
  const history = useLoad(load)
  const [voiding, setVoiding] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  const lineById = useMemo(() => new Map(lines.map((l) => [l.lineId, l])), [lines])
  const byBatch = useMemo(() => {
    const map = new Map<string, Entry[]>()
    const add = (batchId: string, e: Entry) => map.set(batchId, [...(map.get(batchId) ?? []), e])
    for (const s of history.data?.serials ?? []) {
      add(s.batchId, {
        id: s.id,
        kind: 'serial',
        label: s.serial,
        lineId: s.lineId,
        at: s.scannedAt,
        entry: s.entryMethod,
        voidedAt: s.voidedAt,
        voidReason: s.voidReason
      })
    }
    for (const c of history.data?.counts ?? []) {
      add(c.batchId, {
        id: c.id,
        kind: 'count',
        label: `${c.qty} ${c.qty === 1 ? 'unit' : 'units'}, no serial`,
        lineId: c.lineId,
        at: c.countedAt,
        entry: 'count',
        voidedAt: c.voidedAt,
        voidReason: c.voidReason
      })
    }
    for (const list of map.values()) list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    return map
  }, [history.data])

  if (!history.data || history.data.batches.length === 0) return null

  const confirmVoid = async (e: Entry) => {
    setError(null)
    try {
      history.set(
        e.kind === 'serial'
          ? await window.ce.orders.voidSerial(e.id, reason)
          : await window.ce.orders.voidCount(e.id, reason)
      )
      setVoiding(null)
      setReason('')
      onChanged()
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="history-heading">
      <h2 id="history-heading" className="text-md font-bold">
        History
      </h2>
      {error && <Notice tone="problem">{error}</Notice>}
      {history.data.batches.map((b) => {
        const serials = byBatch.get(b.id) ?? []
        return (
          <details key={b.id} open={serials.length <= 40} className="border border-rule bg-surface">
            <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-5 px-4 py-2">
              <span className="font-bold">Batch {b.batchNumber}</span>
              <span>{formatDisplayTime(b.serialisedAt)}</span>
              <span className="text-muted">Captured by {b.capturedBy}</span>
              {b.stockRef && (
                <span className="text-muted">
                  Stock ref <span className="font-mono">{b.stockRef}</span>
                </span>
              )}
              <span className="ml-auto">
                {b.serialCount} serials{b.voidedCount > 0 ? `, ${b.voidedCount} voided` : ''}
                {b.countedCount > 0 ? `, ${b.countedCount} without serial` : ''},{' '}
                <b className="font-semibold">{b.lockedAt ? 'locked' : b.finishedAt ? 'finished' : 'open'}</b>
              </span>
              {(b.finishedAt || b.lockedAt) && b.serialCount + b.countedCount > 0 && (
                <Link
                  to={`/orders/${orderId}/export?batch=${b.id}`}
                  className="text-ink underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  Export batch {b.batchNumber}
                </Link>
              )}
            </summary>
            <table className="ledger">
              <thead>
                <tr>
                  <th>Serial</th>
                  <th>Line</th>
                  <th>Captured</th>
                  <th>Entry</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {serials.map((s) => {
                  const line = lineById.get(s.lineId)
                  return (
                    <tr key={s.id} className={s.voidedAt ? 'text-muted' : undefined}>
                      <td
                        className={`${s.kind === 'serial' ? 'font-mono' : ''} ${s.voidedAt ? 'line-through' : 'font-semibold'}`}
                      >
                        {s.label}
                      </td>
                      <td>
                        <span className="font-mono">{line?.psReference ?? line?.reference ?? ''}</span>{' '}
                        <span className="text-muted">{line?.description ?? ''}</span>
                      </td>
                      <td>{formatDisplayTime(s.at)}</td>
                      <td>{s.entry}</td>
                      <td>
                        {s.voidedAt ? (
                          <span>
                            Voided {formatDisplayTime(s.voidedAt)}: {s.voidReason}
                          </span>
                        ) : voiding === s.id ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <input
                              className="field w-[260px]"
                              aria-label={`Reason for voiding ${s.label}`}
                              placeholder="Reason, e.g. unit swapped"
                              value={reason}
                              autoFocus
                              onChange={(e) => setReason(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  void confirmVoid(s)
                                } else if (e.key === 'Escape') setVoiding(null)
                              }}
                            />
                            <button type="button" className="btn btn-primary" onClick={() => void confirmVoid(s)}>
                              {s.kind === 'serial' ? 'Void serial' : 'Void count'}
                            </button>
                            <button type="button" className="btn btn-secondary" onClick={() => setVoiding(null)}>
                              Keep it
                            </button>
                          </span>
                        ) : (
                          <span className="flex items-center gap-3">
                            Live
                            <button
                              type="button"
                              className="text-ink underline"
                              onClick={() => {
                                setVoiding(s.id)
                                setReason('')
                              }}
                            >
                              Void
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </details>
        )
      })}
    </section>
  )
}
