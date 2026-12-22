import { zodResolver } from '@hookform/resolvers/zod'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useFieldArray, useForm, type UseFormRegisterReturn } from 'react-hook-form'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { z } from 'zod'
import type { OrderDetail } from '@shared/domain'
import type { OrderImportSaved } from '@shared/imports'
import { orderHeaderInputSchema } from '@shared/schemas/orders'
import { orderEditLineSchema, type OrderSave } from '@shared/schemas/screens'
import { formatDisplayTime, fromDateInput, toDateInput } from '@shared/time'
import { OrderHistory } from '../components/OrderHistory'
import { Notice, StatusChip, statusText } from '../components/Status'
import { errorText, orderName, useDebounced, useLoad } from '../lib/load'

const formSchema = z.object({
  header: orderHeaderInputSchema.omit({ customerId: true, orderDate: true }).extend({
    orderDate: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Pick a date.')
  }),
  company: z.string().trim().max(200),
  contactPerson: z.string().trim().max(120),
  vatNumber: z.string().trim().max(40),
  lines: z.array(orderEditLineSchema).min(1, 'Add at least one line.')
})
type FormInput = z.input<typeof formSchema>
type FormOutput = z.output<typeof formSchema>

const blankLine = (): FormInput['lines'][number] => ({ lineId: null, reference: '', description: '', qtyOrdered: 1 })

function toForm(d: OrderDetail | null): FormInput {
  if (!d) {
    return {
      header: {
        psOrderId: '',
        psReference: '',
        invoiceNo: '',
        deliverySlipNo: '',
        customerPo: '',
        orderDate: toDateInput(new Date().toISOString()),
        notes: ''
      },
      company: '',
      contactPerson: '',
      vatNumber: '',
      lines: [blankLine()]
    }
  }
  const o = d.order
  return {
    header: {
      psOrderId: o.psOrderId ?? '',
      psReference: o.psReference ?? '',
      invoiceNo: o.invoiceNo ?? '',
      deliverySlipNo: o.deliverySlipNo ?? '',
      customerPo: o.customerPo ?? '',
      orderDate: o.orderDate ? toDateInput(o.orderDate) : '',
      psPrivateNote: o.psPrivateNote,
      notes: o.notes ?? ''
    },
    company: d.customer?.company ?? '',
    contactPerson: d.customer?.contactPerson ?? '',
    vatNumber: d.customer?.vatNumber ?? '',
    lines: d.lines.map((l) => ({
      lineId: l.lineId,
      reference: l.psReference ?? l.reference,
      description: l.description,
      psSupplierReference: l.psSupplierReference,
      qtyOrdered: l.ordered
    }))
  }
}

function Field({
  label,
  error,
  children,
  className = ''
}: {
  label: string
  error?: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="caps">{label}</span>
      {children}
      {error && <span className="text-sm font-semibold text-problem">{error}</span>}
    </label>
  )
}

function Input({
  reg,
  error,
  className = '',
  ...rest
}: { reg: UseFormRegisterReturn; error?: string; className?: string } & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'className'
>) {
  return (
    <input
      className={`field ${className}`}
      autoComplete="off"
      aria-invalid={error ? 'true' : 'false'}
      {...rest}
      {...reg}
    />
  )
}

export function OrderEditPage() {
  const { orderId } = useParams()
  const isNew = !orderId
  const navigate = useNavigate()
  const location = useLocation()
  const imported = (location.state as { imported?: OrderImportSaved } | null)?.imported ?? null

  const load = useCallback(() => (orderId ? window.ce.orders.get(orderId) : Promise.resolve(null)), [orderId])
  const loaded = useLoad(load)
  const detail = loaded.data

  const [message, setMessage] = useState<{ tone: 'complete' | 'problem'; text: string } | null>(null)
  const [confirm, setConfirm] = useState<'cancel' | 'delete' | null>(null)
  const [cancelReason, setCancelReason] = useState('')

  const { register, control, handleSubmit, reset, getValues, setValue, formState } = useForm<
    FormInput,
    unknown,
    FormOutput
  >({
    resolver: zodResolver(formSchema),
    defaultValues: toForm(null)
  })
  const lines = useFieldArray({ control, name: 'lines' })

  useEffect(() => {
    if (detail) reset(toForm(detail))
  }, [detail, reset])

  // Type-ahead lists for the customer and the reference being typed.
  const [companyQuery, setCompanyQuery] = useState('')
  const [refQuery, setRefQuery] = useState('')
  const settledCompany = useDebounced(companyQuery.trim())
  const settledRef = useDebounced(refQuery.trim())
  const customers = useLoad(
    useCallback(
      () => (settledCompany ? window.ce.customers.search(settledCompany) : Promise.resolve([])),
      [settledCompany]
    )
  )
  const products = useLoad(
    useCallback(() => (settledRef ? window.ce.products.search(settledRef) : Promise.resolve([])), [settledRef])
  )

  const progress = useMemo(() => new Map((detail?.lines ?? []).map((l) => [l.lineId, l])), [detail])

  const onSubmit = handleSubmit(async (v) => {
    setMessage(null)
    const original = detail?.order.orderDate ?? null
    const orderDate = v.header.orderDate
      ? original && toDateInput(original) === v.header.orderDate
        ? original
        : fromDateInput(v.header.orderDate)
      : null
    const input: OrderSave = {
      orderId: orderId ?? null,
      header: { ...v.header, orderDate },
      customer: v.company ? { company: v.company, contactPerson: v.contactPerson, vatNumber: v.vatNumber } : null,
      lines: v.lines
    }
    try {
      const saved = await window.ce.orders.save(input)
      if (isNew) {
        void navigate(`/orders/${saved.order.id}`, { replace: true })
      } else {
        loaded.set(saved)
        setMessage({ tone: 'complete', text: 'Saved.' })
      }
    } catch (e) {
      setMessage({ tone: 'problem', text: errorText(e) })
    }
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void onSubmit()
      } else if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'e' && orderId) {
        e.preventDefault()
        void navigate(`/orders/${orderId}/export`)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, onSubmit, orderId])

  async function act(run: () => Promise<OrderDetail | void>, done: string) {
    setMessage(null)
    try {
      const next = await run()
      setConfirm(null)
      if (next) {
        loaded.set(next)
        setMessage({ tone: 'complete', text: done })
      }
    } catch (e) {
      setMessage({ tone: 'problem', text: errorText(e) })
    }
  }

  if (!isNew && !detail) {
    return loaded.error ? <Notice tone="problem">{loaded.error}</Notice> : null
  }

  const order = detail?.order ?? null
  const errors = formState.errors
  const cancelled = Boolean(order?.cancelledAt)

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <div className="caps">{order?.source === 'pdf-import' ? 'PrestaShop order' : 'Manual order'}</div>
          {/* Mono for an order number or reference only; words stay in the sans. */}
          <h1
            className={`text-title font-semibold ${order && (order.psOrderId ?? order.psReference) ? 'font-mono' : ''}`}
          >
            {order ? (order.psOrderId ?? order.psReference ?? 'Manual order') : 'New order'}
          </h1>
        </div>
        {order && (
          <div className="mb-1">
            <StatusChip status={order.status}>{statusText(order)}</StatusChip>
          </div>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <Link to="/orders" className="btn btn-secondary no-underline">
            Back to orders
          </Link>
          {order && !cancelled && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={formState.isDirty}
              title={formState.isDirty ? 'Save the changes first' : undefined}
              onClick={() => void navigate(`/serialise/${order.id}`)}
            >
              Serialise
            </button>
          )}
          {order && (
            <Link to={`/orders/${order.id}/export`} className="btn btn-secondary no-underline">
              Export <span className="key">Ctrl+E</span>
            </Link>
          )}
          <button type="submit" className="btn btn-primary" disabled={formState.isSubmitting}>
            Save <span className="key">Ctrl+S</span>
          </button>
        </div>
      </div>

      {imported && order?.id === imported.orderId && (
        <Notice tone="complete">
          {imported.created
            ? `Imported with ${imported.linesAdded} lines.`
            : `${imported.linesAdded} new ${imported.linesAdded === 1 ? 'line' : 'lines'} added from the PDF.`}
        </Notice>
      )}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {cancelled && order?.cancelledAt && (
        <Notice tone="warning">Cancelled {formatDisplayTime(order.cancelledAt)}. Reopen it to capture serials.</Notice>
      )}

      <section className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3 border border-rule bg-surface p-4">
        <Field label="Order ID" error={errors.header?.psOrderId?.message}>
          <Input reg={register('header.psOrderId')} error={errors.header?.psOrderId?.message} className="font-mono" />
        </Field>
        <Field label="Reference" error={errors.header?.psReference?.message}>
          <Input reg={register('header.psReference')} className="font-mono uppercase" />
        </Field>
        <Field label="Order date" error={errors.header?.orderDate?.message}>
          <Input reg={register('header.orderDate')} type="date" />
        </Field>
        <Field label="Invoice" error={errors.header?.invoiceNo?.message}>
          <Input reg={register('header.invoiceNo')} className="font-mono" />
        </Field>
        <Field label="Delivery slip" error={errors.header?.deliverySlipNo?.message}>
          <Input reg={register('header.deliverySlipNo')} className="font-mono" />
        </Field>
        <Field label="Customer PO" error={errors.header?.customerPo?.message}>
          <Input reg={register('header.customerPo')} />
        </Field>
      </section>

      <section className="grid grid-cols-[2fr_1fr_1fr] gap-3 border border-rule bg-surface p-4">
        <Field label="Customer company" error={errors.company?.message}>
          <Input
            reg={register('company', {
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCompanyQuery(e.target.value),
              onBlur: () => {
                const pick = (customers.data ?? []).find(
                  (c) => c.company.toLowerCase() === getValues('company').trim().toLowerCase()
                )
                if (!pick) return
                if (!getValues('vatNumber') && pick.vatNumber)
                  setValue('vatNumber', pick.vatNumber, { shouldDirty: true })
                if (!getValues('contactPerson') && pick.contactPerson)
                  setValue('contactPerson', pick.contactPerson, { shouldDirty: true })
              }
            })}
            list="customer-options"
          />
        </Field>
        <Field label="VAT number" error={errors.vatNumber?.message}>
          <Input reg={register('vatNumber')} className="font-mono" />
        </Field>
        <Field label="Contact name" error={errors.contactPerson?.message}>
          <Input reg={register('contactPerson')} />
        </Field>
        <datalist id="customer-options">
          {(customers.data ?? []).map((c) => (
            <option key={c.id} value={c.company}>
              {c.vatNumber ? `VAT ${c.vatNumber}` : ''}
            </option>
          ))}
        </datalist>
      </section>

      {order?.psPrivateNote && (
        <section className="border border-rule bg-surface p-4">
          <div className="caps mb-1">Private note from PrestaShop</div>
          <p className="whitespace-pre-wrap">{order.psPrivateNote}</p>
        </section>
      )}

      <section className="border border-rule bg-surface">
        <table className="ledger">
          <thead>
            <tr>
              <th className="w-[200px]">Reference</th>
              <th>Product</th>
              <th className="num w-[110px]">Ordered</th>
              <th className="num w-[100px]">Captured</th>
              <th className="w-[90px]">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.fields.map((f, i) => {
              const saved = f.lineId ? progress.get(f.lineId) : undefined
              const hasSerials = (saved?.serialised ?? 0) + (saved?.counted ?? 0) > 0
              const lineErrors = errors.lines?.[i]
              return (
                <tr key={f.id}>
                  <td>
                    <Input
                      reg={register(`lines.${i}.reference`, {
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) => setRefQuery(e.target.value),
                        onBlur: () => {
                          const ref = getValues(`lines.${i}.reference`).trim().toUpperCase()
                          const pick = (products.data ?? []).find((p) => p.reference === ref)
                          if (pick && !getValues(`lines.${i}.description`).trim())
                            setValue(`lines.${i}.description`, pick.description, { shouldDirty: true })
                        }
                      })}
                      aria-label={`Line ${i + 1} reference`}
                      error={lineErrors?.reference?.message}
                      className="w-full font-mono uppercase"
                      list="product-options"
                      readOnly={hasSerials}
                      title={hasSerials ? 'This line has units captured, so its reference cannot change.' : undefined}
                    />
                    {lineErrors?.reference && (
                      <div className="text-sm font-semibold text-problem">{lineErrors.reference.message}</div>
                    )}
                  </td>
                  <td>
                    <Input
                      reg={register(`lines.${i}.description`)}
                      aria-label={`Line ${i + 1} product`}
                      error={lineErrors?.description?.message}
                      className="w-full"
                    />
                    {lineErrors?.description && (
                      <div className="text-sm font-semibold text-problem">{lineErrors.description.message}</div>
                    )}
                    {saved && !saved.requiresSerial && <div className="text-sm text-muted">Quantity only</div>}
                  </td>
                  <td className="num">
                    <Input
                      reg={register(`lines.${i}.qtyOrdered`, { valueAsNumber: true })}
                      aria-label={`Line ${i + 1} quantity`}
                      error={lineErrors?.qtyOrdered?.message}
                      className="w-[90px] text-right font-mono"
                      type="number"
                      min={1}
                    />
                    {lineErrors?.qtyOrdered && (
                      <div className="text-sm font-semibold text-problem">{lineErrors.qtyOrdered.message}</div>
                    )}
                  </td>
                  <td className="num font-mono">{saved ? saved.serialised + saved.counted : ''}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={hasSerials}
                      title={hasSerials ? 'Void its serials and counts before removing this line.' : undefined}
                      onClick={() => lines.remove(i)}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <datalist id="product-options">
          {(products.data ?? []).map((p) => (
            <option key={p.reference} value={p.reference}>
              {p.description}
            </option>
          ))}
        </datalist>
        <div className="flex items-center gap-3 border-t border-rule px-3 py-2">
          <button type="button" className="btn btn-secondary" onClick={() => lines.append(blankLine())}>
            Add line
          </button>
          {errors.lines?.root?.message && (
            <span className="font-semibold text-problem">{errors.lines.root.message}</span>
          )}
          {errors.lines?.message && <span className="font-semibold text-problem">{errors.lines.message}</span>}
        </div>
      </section>

      <Field label="Notes">
        <textarea className="field min-h-[72px]" {...register('header.notes')} />
      </Field>

      {detail && (
        <OrderHistory orderId={detail.order.id} lines={detail.lines} version={detail} onChanged={loaded.reload} />
      )}

      {order && (
        <section className="flex flex-wrap items-center gap-3 border-t border-rule pt-3">
          {cancelled ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void act(() => window.ce.orders.reopen(order.id), 'Reopened.')}
            >
              Reopen order
            </button>
          ) : confirm === 'cancel' ? (
            <>
              <label className="flex items-center gap-2">
                <span>Reason</span>
                <input
                  className="field w-[320px]"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void act(() => window.ce.orders.cancel(order.id, cancelReason || null), 'Cancelled.')}
              >
                Cancel this order
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm('cancel')}>
              Cancel order
            </button>
          )}
          {confirm === 'delete' ? (
            <>
              <span className="font-semibold">Delete {orderName(order)} for good?</span>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  void act(async () => {
                    await window.ce.orders.remove(order.id)
                    void navigate('/orders', { replace: true })
                  }, '')
                }
              >
                Delete
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
                Keep it
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={order.done > 0}
              title={order.done > 0 ? 'An order with units captured cannot be deleted. Cancel it instead.' : undefined}
              onClick={() => setConfirm('delete')}
            >
              Delete order
            </button>
          )}
        </section>
      )}
    </form>
  )
}
