import { useState, type ReactNode } from 'react'
import type { OrderImportLine, OrderImportPreview, OrderImportSaved } from '@shared/imports'
import { formatDisplayTime } from '@shared/time'

interface LineDraft {
  reference: string
  description: string
  supplierReference: string | null
  quantity: string
  existing: OrderImportLine['existing']
  match: OrderImportLine['match']
  supplierDiffers: boolean
}

function Field({
  id,
  label,
  value,
  onChange,
  width = 'w-[200px]',
  mono,
  help
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  width?: string
  mono?: boolean
  help?: string
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input
        id={id}
        className={`field ${width} ${mono ? 'font-mono' : ''}`}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={help ? `${id}-help` : undefined}
      />
      {help && (
        <span id={`${id}-help`} className="max-w-[44ch] text-sm text-muted">
          {help}
        </span>
      )}
    </div>
  )
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border border-rule bg-surface">
      <h2 className="border-b border-rule px-4 py-2 text-base font-bold">{title}</h2>
      <div className="px-4 py-3">{children}</div>
    </section>
  )
}

/** What the line will become, in words. Status is never shown by colour alone. */
function matchText(line: LineDraft): { text: string; flag: boolean } {
  const serial = (on: boolean) => (on ? 'serial-tracked' : 'quantity only')
  switch (line.match.kind) {
    case 'listed':
      return { text: `In the price list, ${serial(line.match.requiresSerial)}`, flag: false }
    case 'alias':
      return {
        text: `Mapped to ${line.match.productReference}, ${serial(line.match.requiresSerial)}`,
        flag: false
      }
    case 'unlisted':
      return {
        text: `Not in the price list (seen on an earlier order), ${serial(line.match.requiresSerial)}`,
        flag: true
      }
    case 'new':
      return { text: `Not in the price list, added as a new product, ${serial(line.match.requiresSerial)}`, flag: true }
  }
}

export function OrderImportReview({
  preview,
  onSaved,
  onCancel
}: {
  preview: OrderImportPreview
  onSaved: (result: OrderImportSaved) => void
  onCancel: () => void
}) {
  const o = preview.order
  const [psOrderId, setPsOrderId] = useState(o.psOrderId ?? '')
  const [psReference, setPsReference] = useState(o.psReference ?? '')
  const [invoiceNo, setInvoiceNo] = useState(o.invoiceNo ?? '')
  const [deliverySlipNo, setDeliverySlipNo] = useState(o.deliverySlipNo ?? '')
  const [customerPo, setCustomerPo] = useState('')
  const [company, setCompany] = useState(preview.customer?.company ?? o.company ?? '')
  const [vatNumber, setVatNumber] = useState(preview.customer?.vatNumber ?? o.vatNumber ?? '')
  const [contactName, setContactName] = useState(o.contactName ?? '')
  const [keepContact, setKeepContact] = useState(true)
  const [lines, setLines] = useState<LineDraft[]>(() =>
    preview.lines.map((l) => ({
      reference: l.reference,
      description: l.description,
      supplierReference: l.supplierReference,
      quantity: l.quantity === null ? '' : String(l.quantity),
      existing: l.existing,
      match: l.match,
      supplierDiffers: l.supplierDiffers
    }))
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const existing = preview.existingOrder
  const toSave = lines.filter((l) => !(existing && l.existing))
  const missingQty = toSave.filter((l) => !/^\d+$/.test(l.quantity.trim()) || Number(l.quantity) < 1)
  const label = psOrderId ? `order ${psOrderId}` : 'this order'

  const setLine = (i: number, patch: Partial<LineDraft>) =>
    setLines((all) => all.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  const save = async () => {
    if (missingQty.length > 0) {
      setError(`Enter a quantity for ${missingQty.map((l) => l.reference).join(', ')}.`)
      return
    }
    if (!existing && company.trim() === '') {
      setError('Enter the customer company. It is printed on the certificate.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      onSaved(
        await window.ce.orderImport.save({
          token: preview.token,
          header: {
            psOrderId,
            psReference,
            invoiceNo,
            deliverySlipNo,
            customerPo,
            orderDate: o.orderDate,
            psPrivateNote: o.privateNote
          },
          customer: company.trim() ? { company, vatNumber, contactPerson: keepContact ? contactName : null } : null,
          lines: toSave.map((l) => ({
            reference: l.reference,
            description: l.description,
            psSupplierReference: l.supplierReference,
            qtyOrdered: Number(l.quantity)
          }))
        })
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const saveLabel = existing
    ? toSave.length === 0
      ? 'Nothing new to add'
      : `Add ${toSave.length} new ${toSave.length === 1 ? 'line' : 'lines'} to ${existing.label}`
    : `Save ${label}`

  return (
    <section aria-labelledby="order-import-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="caps">Import PrestaShop order, review. Nothing saved yet</p>
          <h1 id="order-import-heading" className="mt-0.5 text-lg font-bold">
            Order {o.psOrderId ?? '(number not found)'} <span className="font-mono">{o.psReference ?? ''}</span>
          </h1>
        </div>
        <p className="break-all text-muted">
          <span className="font-mono">{preview.fileName}</span>
          {o.orderDate ? ` · ordered ${formatDisplayTime(o.orderDate)}` : ''} · {o.lines.length} lines read
          {o.expectedLines !== null ? ` of ${o.expectedLines}` : ''}
        </p>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void save()}
            disabled={busy || (existing !== null && toSave.length === 0)}
          >
            {busy ? 'Saving' : saveLabel}
          </button>
        </div>
      </div>

      {existing && (
        <p role="note" className="border border-warning bg-warning-tint px-4 py-2 text-warning">
          <b>{existing.label.charAt(0).toUpperCase() + existing.label.slice(1)} is already in the app.</b> Only lines
          whose reference is not on it yet are added. Lines already on the order are left as they are.
        </p>
      )}
      {o.warnings.length > 0 && (
        <ul role="note" className="border border-warning bg-warning-tint px-4 py-2 text-warning">
          {o.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="border border-problem bg-problem-tint px-4 py-2 font-semibold text-problem">
          {error}
        </p>
      )}

      {!existing && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="PrestaShop numbers">
            <div className="flex flex-wrap gap-4">
              <Field id="imp-order" label="Order ID" value={psOrderId} onChange={setPsOrderId} width="w-[120px]" mono />
              <Field
                id="imp-ref"
                label="Reference"
                value={psReference}
                onChange={setPsReference}
                width="w-[160px]"
                mono
              />
              <Field id="imp-inv" label="Invoice" value={invoiceNo} onChange={setInvoiceNo} mono />
              <Field id="imp-slip" label="Delivery slip" value={deliverySlipNo} onChange={setDeliverySlipNo} mono />
              <Field
                id="imp-po"
                label="Customer PO"
                value={customerPo}
                onChange={setCustomerPo}
                help="Not on the PrestaShop page. Add it if the customer gave one."
              />
            </div>
          </Panel>
          <Panel title="Customer">
            <div className="flex flex-wrap gap-4">
              <Field
                id="imp-company"
                label="Company"
                value={company}
                onChange={setCompany}
                width="w-[280px]"
                help={
                  preview.customer
                    ? 'Already in the app: this order is linked to the existing customer.'
                    : 'From the invoice address.'
                }
              />
              <Field id="imp-vat" label="VAT number" value={vatNumber} onChange={setVatNumber} mono />
              <div className="flex flex-col gap-1">
                <Field
                  id="imp-contact"
                  label="Contact name"
                  value={contactName}
                  onChange={setContactName}
                  width="w-[240px]"
                />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={keepContact} onChange={(e) => setKeepContact(e.target.checked)} />
                  Keep the contact name (personal information)
                </label>
              </div>
            </div>
            <p className="mt-2 text-sm text-muted">
              Email, phone and street address in the PDF are not read or stored.
            </p>
          </Panel>
        </div>
      )}

      {o.privateNote && (
        <Panel title="Private note from PrestaShop">
          <p className="whitespace-pre-wrap">{o.privateNote}</p>
          <p className="mt-1 text-sm text-muted">Kept read-only on the order and shown on the serialise screen.</p>
        </Panel>
      )}

      <div className="overflow-x-auto border border-rule bg-surface">
        <table className="ledger">
          <thead>
            <tr>
              <th scope="col" className="num w-[40px]">
                #
              </th>
              <th scope="col">Reference</th>
              <th scope="col">Product as ordered</th>
              <th scope="col" className="num w-[90px]">
                Qty
              </th>
              <th scope="col">Check</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const m = matchText(l)
              const skipped = existing !== null && l.existing !== null
              const qtyId = `imp-qty-${i}`
              const badQty = !skipped && missingQty.includes(l)
              return (
                <tr key={`${l.reference}-${i}`} className={skipped ? 'text-muted' : ''}>
                  <td className="num">{i + 1}</td>
                  <td>
                    <span className="font-mono font-medium">{l.reference}</span>
                    {l.supplierReference && l.supplierDiffers && (
                      <div className="font-mono text-sm text-muted">supplier {l.supplierReference}</div>
                    )}
                  </td>
                  <td>
                    {skipped ? (
                      l.description
                    ) : (
                      <input
                        aria-label={`Product name, line ${i + 1}`}
                        className="field w-full"
                        value={l.description}
                        onChange={(e) => setLine(i, { description: e.target.value })}
                      />
                    )}
                  </td>
                  <td className="num">
                    {skipped ? (
                      l.existing?.quantity
                    ) : (
                      <input
                        id={qtyId}
                        aria-label={`Quantity, line ${i + 1}`}
                        aria-invalid={badQty ? 'true' : 'false'}
                        inputMode="numeric"
                        className="field w-[70px] text-right"
                        value={l.quantity}
                        onChange={(e) => setLine(i, { quantity: e.target.value })}
                      />
                    )}
                  </td>
                  <td className="text-sm">
                    {skipped ? (
                      <span>Already on the order, not added</span>
                    ) : (
                      <>
                        <span className={m.flag ? 'font-semibold text-outstanding' : ''}>{m.text}</span>
                        {l.supplierDiffers && (
                          <div className="font-semibold text-outstanding">
                            References disagree: PrestaShop supplier reference is {l.supplierReference}. The app uses
                            the reference.
                          </div>
                        )}
                        {l.existing && !existing && <div>Also on the order already</div>}
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="max-w-[80ch] text-sm text-muted">
        Prices and stock levels in the PDF are not read. The PDF itself is not kept, only its fingerprint (SHA-256).
      </p>
    </section>
  )
}
