import { useState, type ReactNode } from 'react'
import type { PricelistApplied, PricelistReport } from '@shared/imports'
import { formatDisplayTime } from '@shared/time'

type MissingChoice = 'keep' | 'inactive'

function Choice({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`min-h-8 border px-2.5 text-sm ${pressed ? 'border-ink bg-ink font-semibold text-surface' : 'border-field bg-surface'}`}
    >
      {children}
    </button>
  )
}

function Row({ label, value, strong, warn }: { label: string; value: number; strong?: boolean; warn?: boolean }) {
  return (
    <tr>
      <th scope="row" className={strong ? 'font-bold' : warn ? 'font-normal text-outstanding' : 'font-normal'}>
        {label}
      </th>
      <td className={`num ${strong || warn ? 'font-bold' : ''} ${warn ? 'text-outstanding' : ''}`}>
        {value.toLocaleString('en-ZA')}
      </td>
    </tr>
  )
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null
  return (
    <details className="border border-rule bg-surface">
      <summary className="cursor-pointer px-4 py-2 font-semibold">
        {title} <span className="font-normal text-muted">({count.toLocaleString('en-ZA')})</span>
      </summary>
      <div className="max-h-[360px] overflow-auto border-t border-rule">{children}</div>
    </details>
  )
}

const Ref = ({ children }: { children: ReactNode }) => <span className="font-mono font-medium">{children}</span>

export function PricelistReview({
  report,
  onApplied,
  onCancel
}: {
  report: PricelistReport
  onApplied: (result: PricelistApplied) => void
  onCancel: () => void
}) {
  const [missing, setMissing] = useState<Record<string, MissingChoice>>(() =>
    Object.fromEntries(report.missing.map((m) => [m.reference, 'keep' as MissingChoice]))
  )
  const [mappings, setMappings] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(report.unmatched.map((u) => [u.reference, null]))
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const merged = report.merged.reduce((n, m) => n + m.count - 1, 0)
  const decisions = report.missing.length + report.unmatched.length

  const apply = async () => {
    setBusy(true)
    setError(null)
    try {
      onApplied(await window.ce.pricelist.apply({ token: report.token, missing, mappings }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="pricelist-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="caps">Update price list, dry run. Nothing saved yet</p>
          <h1 id="pricelist-heading" className="mt-0.5 break-all font-mono text-lg font-semibold">
            {report.fileName}
          </h1>
        </div>
        <p className="text-muted">
          {report.format === 'pdf' ? `${report.pages} pages` : report.format.toUpperCase()}
          {report.edition ? ` · edition ${report.edition}` : ' · edition not found'}
          {report.previousEdition ? ` · last applied ${report.previousEdition}` : ''}
        </p>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void apply()} disabled={busy}>
            {busy ? 'Applying' : `Apply ${report.uniqueProducts.toLocaleString('en-ZA')} products`}
          </button>
        </div>
      </div>

      {report.alreadyApplied && (
        <p role="note" className="border border-warning bg-warning-tint px-4 py-2 text-warning">
          <b>Already applied.</b> This exact file was applied by {report.alreadyApplied.appliedBy} on{' '}
          {formatDisplayTime(report.alreadyApplied.appliedAt)}. Applying it again changes nothing but is allowed.
        </p>
      )}
      {error && (
        <p role="alert" className="border border-problem bg-problem-tint px-4 py-2 font-semibold text-problem">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-[300px] flex-[1_1_300px] border border-rule bg-surface">
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">Report</th>
                <th scope="col" className="num">
                  Rows
                </th>
              </tr>
            </thead>
            <tbody>
              <Row label="Article numbers read" value={report.rowsRead} />
              <Row label="Listed in more than one section, merged" value={merged} />
              <Row label="Not a product line, skipped" value={report.skipped.length} />
              <Row label="Products in this list" value={report.uniqueProducts} strong />
              <Row label="New" value={report.added.length} />
              <Row label="Description or section changed" value={report.changed.length} />
              <Row label="Back in the list" value={report.reactivated.length} />
              <Row label="Added by hand or from orders, now listed" value={report.nowListed.length} />
              <Row label="Unchanged" value={report.unchanged} />
              <Row label="Starting ASS (quantity only when new)" value={report.startingAss} />
              <Row label="Need a decision before applying" value={decisions} warn={decisions > 0} />
            </tbody>
          </table>
        </div>

        <div className="min-w-0 flex-[999_1_560px] overflow-x-auto border border-rule bg-surface">
          {decisions === 0 ? (
            <p className="px-4 py-3">
              Nothing needs a decision. Every product in the app is in this list, and every order reference matches.
            </p>
          ) : (
            <table className="ledger">
              <thead>
                <tr>
                  <th scope="col" className="w-[18%]">
                    Reference
                  </th>
                  <th scope="col" className="w-[30%]">
                    Found
                  </th>
                  <th scope="col">Problem and choice</th>
                </tr>
              </thead>
              <tbody>
                {report.unmatched.map((u) => (
                  <tr key={`u-${u.reference}`} className="align-top">
                    <th scope="row">
                      <Ref>{u.reference}</Ref>
                    </th>
                    <td>
                      {u.description}
                      <div className="text-sm text-muted">
                        On {u.orderLines} order {u.orderLines === 1 ? 'line' : 'lines'}
                        {u.hasSerials ? ', serials captured' : ''}
                      </div>
                    </td>
                    <td>
                      <b className="text-outstanding">Not in the {report.edition ?? 'new'} list.</b>{' '}
                      {u.suggestions.length > 0
                        ? 'Map it to a list reference so its order lines use that product, or keep it as it is.'
                        : 'No close match in the list. Keep it as it is, or fix the reference in PrestaShop.'}
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {u.suggestions.map((s) => (
                          <Choice
                            key={s.reference}
                            pressed={mappings[u.reference] === s.reference}
                            onClick={() => setMappings((m) => ({ ...m, [u.reference]: s.reference }))}
                          >
                            Map to <span className="font-mono">{s.reference}</span>
                          </Choice>
                        ))}
                        <Choice
                          pressed={mappings[u.reference] === null}
                          onClick={() => setMappings((m) => ({ ...m, [u.reference]: null }))}
                        >
                          Keep as is
                        </Choice>
                      </div>
                      {u.suggestions.length > 0 && (
                        <ul className="mt-1.5 text-sm text-muted">
                          {u.suggestions.map((s) => (
                            <li key={s.reference}>
                              <span className="font-mono">{s.reference}</span> {s.description}. {s.why}.
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))}
                {report.missing.map((m) => (
                  <tr key={`m-${m.reference}`} className="align-top">
                    <th scope="row">
                      <Ref>{m.reference}</Ref>
                    </th>
                    <td>
                      {m.description}
                      {m.orderLines > 0 && (
                        <div className="text-sm text-muted">
                          On {m.orderLines} order {m.orderLines === 1 ? 'line' : 'lines'}
                        </div>
                      )}
                    </td>
                    <td>
                      <b className="text-outstanding">Not in the {report.edition ?? 'new'} list.</b> Old orders keep
                      this reference either way. Inactive products are hidden from new orders.
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Choice
                          pressed={missing[m.reference] === 'inactive'}
                          onClick={() => setMissing((s) => ({ ...s, [m.reference]: 'inactive' }))}
                        >
                          Mark inactive
                        </Choice>
                        <Choice
                          pressed={missing[m.reference] === 'keep'}
                          onClick={() => setMissing((s) => ({ ...s, [m.reference]: 'keep' }))}
                        >
                          Keep active
                        </Choice>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Section title="New products" count={report.added.length}>
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">Reference</th>
                <th scope="col">Description</th>
                <th scope="col">Section</th>
                <th scope="col">Serials</th>
              </tr>
            </thead>
            <tbody>
              {report.added.map((a) => (
                <tr key={a.reference}>
                  <td>
                    <Ref>{a.reference}</Ref>
                  </td>
                  <td>{a.description}</td>
                  <td className="text-muted">{a.section ?? ''}</td>
                  <td>{a.requiresSerial ? 'Serial-tracked' : 'Quantity only'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
        <Section title="Description or section changed" count={report.changed.length}>
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">Reference</th>
                <th scope="col">Was</th>
                <th scope="col">Becomes</th>
              </tr>
            </thead>
            <tbody>
              {report.changed.map((c) => (
                <tr key={c.reference}>
                  <td>
                    <Ref>{c.reference}</Ref>
                  </td>
                  <td>
                    {c.before.description}
                    <div className="text-sm text-muted">{c.before.section ?? ''}</div>
                  </td>
                  <td>
                    {c.after.description}
                    <div className="text-sm text-muted">{c.after.section ?? ''}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
        <Section title="Back in the list, made active again" count={report.reactivated.length}>
          <ul className="px-4 py-2">
            {report.reactivated.map((r) => (
              <li key={r.reference}>
                <Ref>{r.reference}</Ref> {r.description}
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Added by hand or from orders, now in the list" count={report.nowListed.length}>
          <ul className="px-4 py-2">
            {report.nowListed.map((r) => (
              <li key={r.reference}>
                <Ref>{r.reference}</Ref> {r.description}{' '}
                <span className="text-muted">(was {r.source === 'manual' ? 'added by hand' : 'from an order'})</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Listed in more than one section, merged" count={report.merged.length}>
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">Reference</th>
                <th scope="col">Description</th>
                <th scope="col" className="num">
                  Times listed
                </th>
                <th scope="col">Sections (first one kept)</th>
              </tr>
            </thead>
            <tbody>
              {report.merged.map((m) => (
                <tr key={m.reference}>
                  <td>
                    <Ref>{m.reference}</Ref>
                  </td>
                  <td>{m.description}</td>
                  <td className="num">{m.count}</td>
                  <td className="text-muted">{m.sections.join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
        <Section title="Skipped" count={report.skipped.length}>
          <ul className="px-4 py-2">
            {report.skipped.map((s, i) => (
              <li key={`${s.code}-${i}`}>
                <Ref>{s.code}</Ref>
                {s.at !== null ? ` (${report.format === 'pdf' ? 'page' : 'row'} ${s.at})` : ''}: {s.reason}
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <p className="max-w-[80ch] text-sm text-muted">
        Prices in the file are not read. Serial-tracked choices already made in the app are never changed by an import,
        and no product is deleted. The file itself is not kept, only its fingerprint (SHA-256).
      </p>
    </section>
  )
}
