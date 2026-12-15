import { useCallback, useMemo, useState } from 'react'
import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table'
import type { ProductRecord } from '@shared/domain'
import { errorText, useDebounced, useLoad } from '../lib/load'
import { Notice } from './Status'

const LIMIT = 300
const SOURCE: Record<ProductRecord['source'], string> = {
  pricelist: 'Price list',
  manual: 'Typed in',
  'order-import': 'From an order'
}

const col = createColumnHelper<ProductRecord>()

export function ProductList({ version }: { version: number }) {
  const [query, setQuery] = useState('')
  const [inactive, setInactive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const settled = useDebounced(query.trim())
  const load = useCallback(() => {
    void version
    return window.ce.products.list(settled, inactive)
  }, [settled, inactive, version])
  const products = useLoad(load)
  const rows = useMemo(() => products.data ?? [], [products.data])

  const toggle = useCallback(
    async (p: ProductRecord) => {
      setError(null)
      try {
        const updated = await window.ce.products.setRequiresSerial(p.id, !p.requiresSerial)
        products.set(rows.map((r) => (r.id === updated.id ? updated : r)))
      } catch (e) {
        setError(errorText(e))
      }
    },
    [products, rows]
  )

  const columns = useMemo(
    () => [
      col.accessor('reference', {
        header: 'Reference',
        cell: (c) => <span className="font-mono font-semibold">{c.getValue()}</span>
      }),
      col.accessor('description', { header: 'Product' }),
      col.accessor('section', {
        header: 'Section',
        cell: (c) => <span className="text-sm">{c.getValue() ?? ''}</span>
      }),
      col.accessor('pricelistEdition', { header: 'Edition', cell: (c) => c.getValue() ?? '' }),
      col.accessor('source', { header: 'Source', cell: (c) => SOURCE[c.getValue()] }),
      col.accessor('requiresSerial', {
        header: 'Serials',
        cell: (c) => (
          <label className="flex items-center gap-2 whitespace-nowrap">
            <input
              type="checkbox"
              checked={c.getValue()}
              aria-label={`${c.row.original.reference} is serial-tracked`}
              onChange={() => void toggle(c.row.original)}
            />
            {c.getValue() ? 'Serial-tracked' : 'Quantity only'}
          </label>
        )
      }),
      col.accessor('active', { header: 'Active', cell: (c) => (c.getValue() ? 'Yes' : 'No, not in the list') })
    ],
    [toggle]
  )
  // TanStack Table is required by the brief. The list is short, so skipping compiler memoisation costs nothing.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel() })

  return (
    <section className="flex flex-col gap-2" aria-labelledby="product-list-heading">
      <h2 id="product-list-heading" className="text-md font-bold">
        Product list
      </h2>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1">
          <span className="caps">Search</span>
          <input
            className="field w-[360px]"
            type="search"
            value={query}
            placeholder="Reference or part of the product name"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 pb-1.5">
          <input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} />
          Show products no longer in the price list
        </label>
      </div>
      <p className="max-w-[80ch] text-muted">
        Untick Serials for items supplied by quantity only. A product that already has serials on an order stays
        serial-tracked.
      </p>
      {(error ?? products.error) && <Notice tone="problem">{error ?? products.error}</Notice>}
      {products.data && rows.length === 0 ? (
        <p className="border border-rule bg-surface px-4 py-3">No products match.</p>
      ) : (
        <div className="border border-rule bg-surface">
          <table className="ledger">
            <thead>
              {table.getHeaderGroups().map((g) => (
                <tr key={g.id}>
                  {g.headers.map((h) => (
                    <th key={h.id} scope="col">
                      {flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((r) => (
                <tr key={r.id} className={r.original.active ? undefined : 'text-muted'}>
                  {r.getVisibleCells().map((c) => (
                    <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length >= LIMIT && <p className="text-muted">Showing the first {LIMIT}. Search to narrow the list.</p>}
    </section>
  )
}
