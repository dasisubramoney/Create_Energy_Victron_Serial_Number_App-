import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { ORDER_STATUSES, type OrderStatus, type OrderSummary } from '@shared/domain'
import type { OrderImportPreview } from '@shared/imports'
import { formatDisplayDate } from '@shared/time'
import { EmptyState, Key } from '../components/EmptyState'
import { OrderImportReview } from '../components/OrderImportReview'
import { Notice, StatusBadge } from '../components/Status'
import { errorText, useDebounced, useLoad } from '../lib/load'

const PAGE = 50
const col = createColumnHelper<OrderSummary>()

const columns = [
  col.accessor('psOrderId', {
    header: 'Order',
    cell: (c) => (
      <Link to={`/orders/${c.row.original.id}`} className="font-mono font-semibold text-ink underline">
        {c.getValue() ?? 'Manual'}
      </Link>
    )
  }),
  col.accessor('psReference', {
    header: 'Reference',
    cell: (c) => <span className="font-mono">{c.getValue() ?? ''}</span>
  }),
  col.accessor('customerCompany', { header: 'Customer', cell: (c) => c.getValue() ?? '' }),
  col.accessor('orderDate', {
    header: 'Date',
    cell: (c) => (c.getValue() ? formatDisplayDate(c.getValue() ?? '') : '')
  }),
  col.accessor('invoiceNo', {
    header: 'Invoice',
    cell: (c) => <span className="font-mono">{c.getValue() ?? ''}</span>
  }),
  col.accessor('lineCount', { header: 'Lines', meta: { num: true } }),
  col.accessor('units', { header: 'Units', meta: { num: true } }),
  col.accessor('done', { header: 'Captured', meta: { num: true } }),
  col.accessor('outstanding', { header: 'Outstanding', meta: { num: true } }),
  col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> })
]

export function OrdersPage() {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<OrderStatus | null>(null)
  const [offset, setOffset] = useState(0)
  const [preview, setPreview] = useState<OrderImportPreview | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const settledQuery = useDebounced(query.trim())

  const load = useCallback(
    () => window.ce.orders.list({ query: settledQuery || undefined, status, limit: PAGE, offset }),
    [settledQuery, status, offset]
  )
  const list = useLoad(load)
  const rows = useMemo(() => list.data?.rows ?? [], [list.data])
  // TanStack Table is required by the brief. The page is small, so skipping compiler memoisation costs nothing.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel(), manualPagination: true })

  const choose = useCallback(async () => {
    setError(null)
    setReading(true)
    try {
      const next = await window.ce.orderImport.choose()
      if (next) setPreview(next)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setReading(false)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || preview || reading) return
      const key = e.key.toLowerCase()
      if (key === 'i') {
        e.preventDefault()
        void choose()
      } else if (key === 'n') {
        e.preventDefault()
        void navigate('/orders/new')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [choose, navigate, preview, reading])

  if (preview) {
    return (
      <OrderImportReview
        preview={preview}
        onCancel={() => {
          void window.ce.orderImport.cancel(preview.token)
          setPreview(null)
        }}
        onSaved={(result) => {
          setPreview(null)
          void navigate(`/orders/${result.orderId}`, { state: { imported: result } })
        }}
      />
    )
  }

  const total = list.data?.total ?? 0
  const filtered = settledQuery !== '' || status !== null
  const match = list.data?.serialMatch ?? null

  return (
    <section aria-labelledby="orders-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h1 id="orders-heading" className="text-lg font-bold">
          Orders
        </h1>
        <button type="button" className="btn btn-secondary ml-auto" onClick={() => void navigate('/orders/new')}>
          New order <span className="key">Ctrl+N</span>
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void choose()} disabled={reading}>
          {reading ? 'Reading the PDF' : 'Import PrestaShop order'} <span className="key">Ctrl+I</span>
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="caps">Search</span>
          <input
            className="field w-[360px]"
            type="search"
            value={query}
            placeholder="Order ID, reference, invoice, customer or serial"
            onChange={(e) => {
              setQuery(e.target.value)
              setOffset(0)
            }}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="caps">Status</span>
          <select
            className="field w-[200px]"
            value={status ?? ''}
            onChange={(e) => {
              setStatus(e.target.value === '' ? null : (e.target.value as OrderStatus))
              setOffset(0)
            }}
          >
            <option value="">All statuses</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      {(error ?? list.error) && <Notice tone="problem">{error ?? list.error}</Notice>}

      {match && (
        <Notice tone={match.voided ? 'warning' : 'complete'}>
          Serial <span className="font-mono font-semibold">{match.serial}</span>{' '}
          {match.voided ? 'was captured and later voided on ' : 'is on '}
          <Link to={`/orders/${match.orderId}`} className="font-semibold underline">
            this order
          </Link>
          .
        </Notice>
      )}

      {list.data && total === 0 && !filtered ? (
        <EmptyState>
          No orders yet. Press <Key>Ctrl+I</Key> to import a PrestaShop order PDF, or <Key>Ctrl+N</Key> to type one in.
        </EmptyState>
      ) : list.data && total === 0 ? (
        <EmptyState>No orders match. Clear the search or pick another status.</EmptyState>
      ) : (
        <div className="border border-rule bg-surface">
          <table className="ledger">
            <thead>
              {table.getHeaderGroups().map((g) => (
                <tr key={g.id}>
                  {g.headers.map((h) => (
                    <th key={h.id} className={isNum(h.column.columnDef.meta) ? 'num' : undefined}>
                      {flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((r) => (
                <tr
                  key={r.id}
                  className="cursor-pointer hover:bg-field-fill"
                  onClick={(e) => {
                    if (!(e.target as HTMLElement).closest('a')) void navigate(`/orders/${r.original.id}`)
                  }}
                >
                  {r.getVisibleCells().map((c) => (
                    <td key={c.id} className={isNum(c.column.columnDef.meta) ? 'num font-mono' : undefined}>
                      {flexRender(c.column.columnDef.cell, c.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > PAGE && (
        <div className="flex items-center gap-3">
          <span className="text-muted">
            {offset + 1} to {Math.min(offset + PAGE, total)} of {total}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - PAGE))}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={offset + PAGE >= total}
            onClick={() => setOffset(offset + PAGE)}
          >
            Next
          </button>
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {list.data ? `${total} orders` : ''}
      </span>
    </section>
  )
}

function isNum(meta: unknown): boolean {
  return typeof meta === 'object' && meta !== null && (meta as { num?: boolean }).num === true
}
