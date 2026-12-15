import { useCallback, useEffect, useState } from 'react'
import type { PricelistImportRecord, ProductsSummary } from '@shared/ipc'
import type { PricelistApplied, PricelistReport } from '@shared/imports'
import { formatDisplayTime } from '@shared/time'
import { EmptyState } from '../components/EmptyState'
import { PricelistReview } from '../components/PricelistReview'
import { ProductList } from '../components/ProductList'

export function ProductsPage() {
  const [summary, setSummary] = useState<ProductsSummary | null>(null)
  const [history, setHistory] = useState<PricelistImportRecord[]>([])
  const [report, setReport] = useState<PricelistReport | null>(null)
  const [applied, setApplied] = useState<PricelistApplied | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [loads, setLoads] = useState(0)
  const reload = useCallback(() => setLoads((n) => n + 1), [])

  useEffect(() => {
    let live = true
    Promise.all([window.ce.products.summary(), window.ce.pricelist.history()])
      .then(([s, h]) => {
        if (!live) return
        setSummary(s)
        setHistory(h)
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      live = false
    }
  }, [loads])

  const choose = async () => {
    setError(null)
    setApplied(null)
    setReading(true)
    try {
      const next = await window.ce.pricelist.choose()
      if (next) setReport(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setReading(false)
    }
  }

  if (report) {
    return (
      <PricelistReview
        report={report}
        onCancel={() => {
          void window.ce.pricelist.cancel(report.token)
          setReport(null)
        }}
        onApplied={(result) => {
          setReport(null)
          setApplied(result)
          reload()
        }}
      />
    )
  }

  return (
    <section aria-labelledby="products-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4">
        <h1 id="products-heading" className="text-lg font-bold">
          Products
        </h1>
        <button type="button" className="btn btn-primary ml-auto" onClick={() => void choose()} disabled={reading}>
          {reading ? 'Reading the file' : 'Update price list'}
        </button>
      </div>

      {error && (
        <p role="alert" className="border border-problem bg-problem-tint px-4 py-2 font-semibold text-problem">
          {error}
        </p>
      )}
      {applied && (
        <p role="status" className="border border-complete bg-complete-tint px-4 py-2 text-complete">
          <b>Price list {applied.edition ?? ''} applied.</b> {applied.added} added, {applied.changed} updated,{' '}
          {applied.deactivated} marked inactive, {applied.mapped} references mapped.
        </p>
      )}

      {summary && summary.total === 0 ? (
        <EmptyState>
          No products yet. Choose Update price list and pick the Victron price list PDF to load every product and
          reference. A spreadsheet (.xlsx or .csv) with columns reference, description and section also works.
        </EmptyState>
      ) : (
        summary && (
          <dl className="flex flex-wrap gap-x-8 gap-y-2 border border-rule bg-surface px-4 py-3">
            {[
              ['Price list edition', summary.edition ?? 'None applied'],
              ['Active products', summary.active.toLocaleString('en-ZA')],
              ['Serial-tracked', summary.serialTracked.toLocaleString('en-ZA')],
              ['From orders, not in the list', summary.notInList.toLocaleString('en-ZA')]
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="caps">{label}</dt>
                <dd className="text-md font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        )
      )}

      {summary && summary.total > 0 && <ProductList version={loads} />}

      {history.length > 0 && (
        <div className="border border-rule bg-surface">
          <h2 className="border-b border-rule px-4 py-2 text-base font-bold">Price lists applied</h2>
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">Applied</th>
                <th scope="col">Edition</th>
                <th scope="col">File</th>
                <th scope="col" className="num">
                  Read
                </th>
                <th scope="col" className="num">
                  Added
                </th>
                <th scope="col" className="num">
                  Updated
                </th>
                <th scope="col" className="num">
                  Inactive
                </th>
                <th scope="col">By</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{formatDisplayTime(h.appliedAt)}</td>
                  <td>{h.edition ?? ''}</td>
                  <td className="break-all font-mono text-sm">{h.fileName}</td>
                  <td className="num">{h.rowsRead}</td>
                  <td className="num">{h.added}</td>
                  <td className="num">{h.changed}</td>
                  <td className="num">{h.deactivated}</td>
                  <td>{h.appliedBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
