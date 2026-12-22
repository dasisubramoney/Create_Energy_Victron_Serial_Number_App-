import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import type { LineChoice, LineProgress, ScanOutcome } from '@shared/domain'
import type { SerialiseView } from '@shared/screens'
import { formatDisplayDate, formatDisplayTime } from '@shared/time'
import { looksLikeVictronSerial } from '@shared/serials'
import { EmptyState, Key } from '../components/EmptyState'
import { Notice, StatusChip, ToneShape, statusText, type Tone } from '../components/Status'
import { errorText, useDebounced, useLoad } from '../lib/load'
import { playScanSound } from '../lib/sound'
import { usePc } from '../state/pc'

/** Keystrokes closer together than this, on average, came from a scanner rather than a person. */
const SCANNER_GAP_MS = 35

interface Banner {
  tone: Tone
  title: string
  detail?: string
  serial?: string
}

interface Rejected {
  id: number
  batchId: string
  serial: string
  text: string
  tone: Tone
  at: string
}

/** The last batch, when no batch is open and it holds something: the one to export after F10. */
function exportableBatch(view: SerialiseView | null) {
  if (!view || view.openBatch) return null
  const last = view.detail.batches.at(-1)
  return last && last.serialCount + last.countedCount > 0 ? last : null
}

const unitsText = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`

interface Prompt {
  serial: string
  choices: LineChoice[]
  resolve: (lineId: string | null) => void
}

export function SerialisePage() {
  const { orderId } = useParams()
  const navigate = useNavigate()
  const [finding, setFinding] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setFinding(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const finder = (
    <OrderFinder
      onPick={(id) => {
        setFinding(false)
        void navigate(`/serialise/${id}`)
      }}
      onClose={orderId ? () => setFinding(false) : null}
    />
  )

  if (!orderId) {
    return (
      <section aria-labelledby="serialise-heading" className="flex flex-col gap-3">
        <h1 id="serialise-heading" className="text-lg font-bold">
          Serialise
        </h1>
        <EmptyState>
          Find the order by order ID, reference, invoice number, customer or serial, then press <Key>F9</Key> to start a
          batch.
        </EmptyState>
        {finder}
      </section>
    )
  }
  return (
    <>
      {finding && finder}
      <SerialiseOrder key={orderId} orderId={orderId} paused={finding} />
    </>
  )
}

function OrderFinder({ onPick, onClose }: { onPick: (orderId: string) => void; onClose: (() => void) | null }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const settled = useDebounced(query.trim(), 150)
  const load = useCallback(
    () =>
      settled
        ? window.ce.orders.list({ query: settled, limit: 8 })
        : window.ce.orders.list({ status: 'Open', limit: 8 }),
    [settled]
  )
  const result = useLoad(load)
  const rows = result.data?.rows ?? []
  const match = result.data?.serialMatch ?? null

  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setIndex((i) => Math.min(i + 1, rows.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const pick = match?.orderId ?? rows[index]?.id
      if (pick) onPick(pick)
    } else if (e.key === 'Escape' && onClose) {
      e.preventDefault()
      onClose()
    }
  }

  return (
    <div role="dialog" aria-label="Find an order" className="max-w-[760px] border-2 border-ink bg-surface p-4">
      <label className="flex flex-col gap-1">
        <span className="caps">Find order</span>
        <input
          className="field font-mono text-md"
          autoFocus
          value={query}
          placeholder="Order ID, reference, invoice, customer or serial"
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
          onKeyDown={onKey}
        />
      </label>
      {match && (
        <p className="mt-2">
          Serial <span className="font-mono font-semibold">{match.serial}</span> is on this order. Press Enter to open
          it.
        </p>
      )}
      <ul className="mt-2 flex flex-col">
        {rows.map((o, i) => (
          <li key={o.id}>
            <button
              type="button"
              className={`grid w-full grid-cols-[110px_120px_1fr_auto] gap-3 border-b border-rule-inner px-2 py-1.5 text-left ${i === index ? 'bg-line-active' : ''}`}
              onClick={() => onPick(o.id)}
            >
              <span className="font-mono font-semibold">{o.psOrderId ?? 'Manual'}</span>
              <span className="font-mono">{o.psReference ?? ''}</span>
              <span className="truncate">{o.customerCompany ?? ''}</span>
              <span className="text-muted">{statusText(o)}</span>
            </button>
          </li>
        ))}
      </ul>
      {result.data && rows.length === 0 && !match && (
        <p className="mt-2 text-muted">
          {query.trim() ? 'No orders match.' : 'No orders yet. Import or type one in on the Orders screen.'}
        </p>
      )}
      <p className="mt-2 text-sm text-muted">Up and down to choose, Enter to open{onClose ? ', Esc to close' : ''}.</p>
    </div>
  )
}

function rejectionOf(o: Exclude<ScanOutcome, { kind: 'accepted' | 'choose-line' | 'empty' }>): Banner {
  switch (o.kind) {
    case 'duplicate':
      return { tone: 'problem', title: 'Duplicate', serial: o.serial, detail: o.message }
    case 'product-code':
      return { tone: 'warning', title: 'Product code', serial: o.serial, detail: o.message }
    case 'line-full':
      return { tone: 'problem', title: 'Line full', serial: o.serial, detail: o.message }
    case 'order-full':
      return { tone: 'problem', title: 'Order full', serial: o.serial, detail: o.message }
  }
}

function SerialiseOrder({ orderId, paused }: { orderId: string; paused: boolean }) {
  const { settings } = usePc()
  const navigate = useNavigate()
  const load = useCallback(() => window.ce.serialise.view(orderId), [orderId])
  const loaded = useLoad(load)
  const view = loaded.data
  const setView = loaded.set

  const [banner, setBanner] = useState<Banner | null>(null)
  const [rejected, setRejected] = useState<Rejected[]>([])
  const [locked, setLocked] = useState<string | null>(null)
  const [lastLine, setLastLine] = useState<string | null>(null)
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [code, setCode] = useState('')
  const [stockRef, setStockRef] = useState('')
  /** The line whose "No serial number" quantity is being entered. */
  const [counting, setCounting] = useState<string | null>(null)
  const [countQty, setCountQty] = useState('')
  const [countError, setCountError] = useState<string | null>(null)

  const scanRef = useRef<HTMLInputElement>(null)
  const stockRefInput = useRef<HTMLInputElement>(null)
  const countInput = useRef<HTMLInputElement>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const keyTimes = useRef<number[]>([])
  const viewRef = useRef<SerialiseView | null>(null)
  const lockRef = useRef<string | null>(null)
  const rejectId = useRef(0)

  useEffect(() => {
    viewRef.current = view
  }, [view])
  useEffect(() => {
    lockRef.current = locked
  }, [locked])

  const openBatch = view?.openBatch ?? null
  const openBatchId = openBatch?.id ?? null
  const savedStockRef = openBatch?.stockRef ?? ''
  // Show the saved stock ref whenever the batch or its saved value changes.
  const stockKey = `${openBatchId ?? ''}|${savedStockRef}`
  const [shownKey, setShownKey] = useState(stockKey)
  if (shownKey !== stockKey) {
    setShownKey(stockKey)
    setStockRef(savedStockRef)
  }

  const focusScan = useCallback(() => {
    requestAnimationFrame(() => scanRef.current?.focus())
  }, [])
  useEffect(() => {
    if (openBatchId && !paused) focusScan()
  }, [openBatchId, paused, focusScan])

  const show = useCallback((b: Banner, sound: 'accepted' | 'warning' | 'problem' | null) => {
    setBanner(b)
    if (sound) playScanSound(sound)
  }, [])

  const reject = useCallback(
    (batchId: string, b: Banner) => {
      rejectId.current += 1
      const entry: Rejected = {
        id: rejectId.current,
        batchId,
        serial: b.serial ?? '',
        text: b.title,
        tone: b.tone,
        at: new Date().toISOString()
      }
      setRejected((r) => [entry, ...r].slice(0, 200))
      show(b, b.tone === 'warning' ? 'warning' : 'problem')
    },
    [show]
  )

  const askLine = useCallback(
    (serial: string, choices: LineChoice[]) =>
      new Promise<string | null>((resolve) => setPrompt({ serial, choices, resolve })),
    []
  )

  const process = useCallback(
    async (raw: string, method: 'scan' | 'typed') => {
      const batch = viewRef.current?.openBatch
      if (!batch) {
        show(
          {
            tone: 'problem',
            title: 'No batch open',
            serial: raw,
            detail: 'Press F9 to start a batch, then scan again.'
          },
          'problem'
        )
        return
      }
      let lineId = lockRef.current
      for (;;) {
        let outcome: ScanOutcome
        try {
          const result = await window.ce.serialise.scan({ batchId: batch.id, code: raw, lineId, method })
          setView(result.view)
          viewRef.current = result.view
          outcome = result.outcome
        } catch (e) {
          reject(batch.id, { tone: 'problem', title: 'Not saved', serial: raw.trim(), detail: errorText(e) })
          return
        }
        if (outcome.kind === 'empty') return
        if (outcome.kind === 'choose-line') {
          playScanSound('warning')
          const pick = await askLine(outcome.serial, outcome.choices)
          setPrompt(null)
          if (!pick) {
            reject(batch.id, {
              tone: 'warning',
              title: 'Not saved',
              serial: outcome.serial,
              detail: 'No line was picked.'
            })
            return
          }
          lineId = pick
          continue
        }
        if (outcome.kind === 'accepted') {
          setLastLine(outcome.line.lineId)
          const left = viewRef.current?.detail.order.outstanding ?? 1
          const lineDone = lockRef.current === outcome.line.lineId && outcome.line.outstanding === 0
          const detail =
            left === 0
              ? `${outcome.line.reference} line. Every unit on this order is captured. Press F10 to finish the batch.`
              : lineDone
                ? `${outcome.line.reference} line is complete. Click the next product to scan.`
                : `${outcome.line.reference} line. ${outcome.line.outstanding} still to scan.`
          if (outcome.formatWarning) {
            show(
              {
                tone: 'warning',
                title: 'Saved, check the label',
                serial: outcome.serial,
                detail: `This does not look like a Victron serial. ${detail}`
              },
              'warning'
            )
          } else {
            show({ tone: 'complete', title: 'Accepted', serial: outcome.serial, detail }, 'accepted')
          }
          return
        }
        reject(batch.id, rejectionOf(outcome))
        return
      }
    },
    [askLine, reject, setView, show]
  )

  const submit = useCallback(
    (raw: string, method: 'scan' | 'typed') => {
      queue.current = queue.current.then(() => process(raw, method))
    },
    [process]
  )

  const startBatch = useCallback(async () => {
    if (viewRef.current?.openBatch) return
    try {
      const r = await window.ce.serialise.startBatch(orderId, stockRef.trim() || null)
      setView(r.view)
      const n = r.view.openBatch?.batchNumber ?? r.view.nextBatchNumber
      show(
        {
          tone: 'complete',
          title: r.resumed ? `Batch ${n} resumed` : `Batch ${n} started`,
          detail: 'Scan the first serial.'
        },
        null
      )
      focusScan()
    } catch (e) {
      show({ tone: 'problem', title: 'Batch not started', detail: errorText(e) }, 'problem')
    }
  }, [focusScan, orderId, setView, show, stockRef])

  const finishBatch = useCallback(async () => {
    const batch = viewRef.current?.openBatch
    if (!batch) return
    await queue.current
    try {
      const r = await window.ce.serialise.finishBatch(batch.id)
      setView(r.view)
      setLocked(null)
      setLastLine(null)
      setCounting(null)
      show(
        r.removedEmpty
          ? { tone: 'muted', title: `Batch ${r.batchNumber} was empty`, detail: 'It was removed.' }
          : {
              tone: 'complete',
              title: `Batch ${r.batchNumber} finished`,
              detail: `${batch.serialCount} serials${
                batch.countedCount > 0 ? ` and ${unitsText(batch.countedCount)} without serial numbers` : ''
              } saved. Press Ctrl+E to export this batch, or F9 to start another.`
            },
        null
      )
    } catch (e) {
      show({ tone: 'problem', title: 'Batch not finished', detail: errorText(e) }, 'problem')
    }
  }, [setView, show])

  const undo = useCallback(async () => {
    const batch = viewRef.current?.openBatch
    if (!batch) return
    await queue.current
    try {
      const r = await window.ce.serialise.undo(batch.id)
      setView(r.view)
      show(
        !r.removed
          ? { tone: 'muted', title: 'Nothing to undo', detail: 'This batch is empty.' }
          : r.removed.kind === 'serial'
            ? { tone: 'warning', title: 'Undone', serial: r.removed.record.serial, detail: 'Removed from this batch.' }
            : {
                tone: 'warning',
                title: 'Undone',
                detail: `${unitsText(r.removed.record.qty)} without serial numbers removed from ${
                  r.view.detail.lines.find((l) => l.lineId === r.removed?.record.lineId)?.reference ?? 'the line'
                }.`
              },
        null
      )
    } catch (e) {
      show({ tone: 'problem', title: 'Not undone', detail: errorText(e) }, 'problem')
    }
    focusScan()
  }, [focusScan, setView, show])

  const saveStockRef = useCallback(async () => {
    const batch = viewRef.current?.openBatch
    if (!batch || (batch.stockRef ?? '') === stockRef.trim()) return
    try {
      setView(await window.ce.serialise.setStockRef(batch.id, stockRef.trim() || null))
    } catch (e) {
      show({ tone: 'problem', title: 'Stock ref not saved', detail: errorText(e) }, 'problem')
    }
  }, [setView, show, stockRef])

  const lines = useMemo(() => view?.detail.lines ?? [], [view])

  /** "No serial number": asks how many units of the line go into this batch. */
  const openCount = useCallback(
    (lineId: string) => {
      const line = lines.find((l) => l.lineId === lineId)
      if (!line || !viewRef.current?.openBatch) return
      if (line.outstanding === 0) {
        show({ tone: 'warning', title: 'Line complete', detail: `${line.reference} has all its units.` }, 'warning')
        focusScan()
        return
      }
      setCounting(lineId)
      setCountQty('')
      setCountError(null)
      requestAnimationFrame(() => countInput.current?.focus())
    },
    [focusScan, lines, show]
  )

  const closeCount = useCallback(() => {
    setCounting(null)
    setCountError(null)
    focusScan()
  }, [focusScan])

  const saveCount = useCallback(async () => {
    const batch = viewRef.current?.openBatch
    const lineId = counting
    if (!batch || !lineId) return
    const qty = Number(countQty)
    if (!Number.isInteger(qty) || qty < 1) {
      setCountError('Enter a whole number of units, 1 or more.')
      return
    }
    await queue.current
    try {
      const r = await window.ce.serialise.count({ batchId: batch.id, lineId, qty })
      setView(r.view)
      viewRef.current = r.view
      setLastLine(lineId)
      setCounting(null)
      setCountError(null)
      const left = r.view.detail.order.outstanding
      show(
        {
          tone: 'complete',
          title: `Counted ${unitsText(qty)}`,
          detail:
            left === 0
              ? `${r.line.reference} line. Every unit on this order is captured. Press F10 to finish the batch.`
              : r.line.outstanding === 0
                ? `${r.line.reference} line is complete. Click the next product.`
                : `${r.line.reference} line. ${r.line.outstanding} still to capture.`
        },
        'accepted'
      )
      focusScan()
    } catch (e) {
      setCountError(errorText(e))
      playScanSound('problem')
    }
  }, [countQty, counting, focusScan, setView, show])

  const lockLine = useCallback(
    (n: number) => {
      if (n === 0) {
        setLocked(null)
        show({ tone: 'muted', title: 'Line released', detail: 'Each serial goes to the line it fits.' }, null)
        return
      }
      const line = lines[n - 1]
      if (!line) return
      if (!line.requiresSerial) {
        openCount(line.lineId)
        return
      }
      if (line.outstanding === 0) {
        show(
          {
            tone: 'warning',
            title: 'Line complete',
            detail: `${line.reference} has all its units. Pick another line.`
          },
          'warning'
        )
        focusScan()
        return
      }
      setLocked(line.lineId)
      show(
        {
          tone: 'complete',
          title: `Scanning to ${line.reference}`,
          detail: `Every scan goes to this line until you click another line or press Alt+0. ${line.outstanding} still to scan.`
        },
        null
      )
      focusScan()
    },
    [focusScan, lines, openCount, show]
  )

  useEffect(() => {
    if (paused) return
    const onKey = (e: KeyboardEvent) => {
      if (prompt) {
        if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.altKey) {
          const pick = prompt.choices[Number(e.key) - 1]
          if (pick) {
            e.preventDefault()
            prompt.resolve(pick.lineId)
          }
        } else if (e.key === 'Escape') {
          e.preventDefault()
          prompt.resolve(null)
        }
        return
      }
      if (counting && e.key === 'Escape') {
        e.preventDefault()
        closeCount()
        return
      }
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        // Straight after a batch is finished, Ctrl+E exports that batch.
        const done = exportableBatch(viewRef.current)
        void navigate(`/orders/${orderId}/export${done ? `?batch=${done.id}` : ''}`)
      } else if (e.key === 'F9') {
        e.preventDefault()
        void startBatch()
      } else if (e.key === 'F10') {
        e.preventDefault()
        void finishBatch()
      } else if (
        e.ctrlKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'z' &&
        e.target !== stockRefInput.current &&
        e.target !== countInput.current
      ) {
        e.preventDefault()
        void undo()
      } else if (e.altKey && !e.ctrlKey && /^Digit[0-9]$/.test(e.code)) {
        e.preventDefault()
        lockLine(Number(e.code.slice(5)))
      } else if (e.altKey && !e.ctrlKey && e.code === 'KeyN') {
        e.preventDefault()
        const target = lockRef.current ?? lastLine
        if (target) openCount(target)
        else
          show(
            {
              tone: 'warning',
              title: 'Pick a line first',
              detail: 'Click a line, then press Alt+N or its No serial number button.'
            },
            'warning'
          )
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [
    closeCount,
    counting,
    finishBatch,
    lastLine,
    lockLine,
    navigate,
    openCount,
    orderId,
    paused,
    prompt,
    show,
    startBatch,
    undo
  ])

  const onScanKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      const raw = e.currentTarget.value
      const times = keyTimes.current
      const gaps = times.slice(1).map((t, i) => t - (times[i] ?? t))
      const average = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : Infinity
      const method = gaps.length >= 3 && average < SCANNER_GAP_MS ? 'scan' : 'typed'
      keyTimes.current = []
      setCode('')
      if (raw.trim()) submit(raw, method)
    } else if (e.key === 'Tab' && !e.shiftKey && openBatch) {
      e.preventDefault()
      stockRefInput.current?.focus()
    } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey) {
      keyTimes.current.push(e.timeStamp)
    }
  }

  // The scan field takes focus back whenever nothing else has it.
  const onScanBlur = () => {
    setTimeout(() => {
      const active = document.activeElement
      if (!active || active === document.body) scanRef.current?.focus()
    }, 0)
  }

  if (!view) {
    return loaded.error ? <Notice tone="problem">{loaded.error}</Notice> : null
  }

  const { detail } = view
  const order = detail.order
  const cancelled = Boolean(order.cancelledAt)
  const activeLine =
    locked ??
    lastLine ??
    (lines.filter((l) => l.outstanding > 0).length === 1
      ? (lines.find((l) => l.outstanding > 0)?.lineId ?? null)
      : null)
  const byLine = new Map(lines.map((l) => [l.lineId, l]))
  const previous = detail.batches.filter((b) => b.id !== openBatch?.id).slice(-1)[0]
  const exportable = exportableBatch(view)
  // Always beside the batch buttons: the last finished batch when no batch is open, else the order.
  const exportButton = (
    <Link
      to={`/orders/${order.id}/export${exportable ? `?batch=${exportable.id}` : ''}`}
      className="btn btn-secondary no-underline"
    >
      {exportable ? `Export batch ${exportable.batchNumber}` : 'Export'} <span className="key">Ctrl+E</span>
    </Link>
  )
  const countingLine = counting ? (byLine.get(counting) ?? null) : null
  const batchUnits = view.batchSerials.length + view.batchCounts.reduce((n, c) => n + c.qty, 0)
  const feed = [
    // A serial saved with a format warning stays marked, so the label can still be checked after the banner has gone.
    ...view.batchSerials.map((s) => {
      const check = !looksLikeVictronSerial(s.serial)
      return {
        key: s.id,
        serial: s.serial,
        text: `${byLine.get(s.lineId)?.reference ?? ''}${check ? ', check label' : ''}`,
        tone: (check ? 'warning' : 'complete') as Tone,
        at: s.scannedAt,
        accepted: true,
        check
      }
    }),
    ...view.batchCounts.map((c) => ({
      key: c.id,
      serial: `${unitsText(c.qty)}, no serial`,
      text: byLine.get(c.lineId)?.reference ?? '',
      tone: 'complete' as Tone,
      at: c.countedAt,
      accepted: true,
      check: false
    })),
    ...rejected
      .filter((r) => r.batchId === openBatch?.id)
      .map((r) => ({
        key: `r${r.id}`,
        serial: r.serial,
        text: r.text,
        tone: r.tone,
        at: r.at,
        accepted: false,
        check: false
      }))
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start gap-6 border border-rule bg-surface px-5 py-4">
        <div>
          <div className="caps">{order.source === 'pdf-import' ? 'PrestaShop order' : 'Manual order'}</div>
          <div className="flex items-baseline gap-3">
            <h1 className="font-mono text-title font-semibold">
              {order.psOrderId ?? order.psReference ?? 'Manual order'}
            </h1>
            {order.psOrderId && order.psReference && (
              <span className="font-mono text-lg text-muted">{order.psReference}</span>
            )}
          </div>
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-1 self-end">
          <Meta label="Customer">{order.customerCompany ?? ''}</Meta>
          <Meta label="Invoice" mono>
            {order.invoiceNo ?? ''}
          </Meta>
          <Meta label="Delivery slip" mono>
            {order.deliverySlipNo ?? ''}
          </Meta>
          <Meta label="Order date">{order.orderDate ? formatDisplayDate(order.orderDate) : ''}</Meta>
        </dl>
        <div className="ml-auto flex flex-col items-end gap-2">
          <StatusChip status={order.status}>{statusText(order)}</StatusChip>
          <div className="flex gap-3 text-sm">
            <Link to={`/orders/${order.id}`} className="text-ink underline">
              Edit order
            </Link>
            <span className="text-muted">
              <Key>Ctrl+F</Key> find another order
            </span>
          </div>
        </div>
      </header>

      {!settings?.userName && (
        <Notice tone="warning">
          Set your name in{' '}
          <Link to="/settings" className="font-semibold underline">
            Settings
          </Link>{' '}
          before capturing serials.
        </Notice>
      )}
      {cancelled && (
        <Notice tone="warning">This order is cancelled. Reopen it on the order page to capture serials.</Notice>
      )}

      <section className="flex flex-wrap items-center gap-x-5 gap-y-2 border border-rule bg-surface px-5 py-3">
        {openBatch ? (
          <>
            <span className="text-md font-bold">Batch {openBatch.batchNumber}</span>
            <span className="text-muted">Started {formatDisplayTime(openBatch.serialisedAt)}</span>
          </>
        ) : (
          <span className="text-md font-bold">No batch open</span>
        )}
        <label className="flex items-center gap-2">
          <span className="caps">Stock ref</span>
          <input
            ref={stockRefInput}
            className="field w-[160px] font-mono"
            value={stockRef}
            maxLength={60}
            onChange={(e) => setStockRef(e.target.value)}
            onBlur={() => void saveStockRef()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (openBatch) {
                  void saveStockRef()
                  focusScan()
                } else void startBatch()
              }
            }}
          />
        </label>
        {previous && (
          <span className="text-muted">
            Batch {previous.batchNumber}: {previous.serialCount} serials
            {previous.countedCount > 0 ? `, ${previous.countedCount} without serial` : ''},{' '}
            {formatDisplayTime(previous.serialisedAt)}
            {previous.lockedAt ? ', locked' : previous.finishedAt ? ', finished' : ''}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          {openBatch ? (
            <>
              {exportButton}
              <button type="button" className="btn btn-secondary" onClick={() => void undo()}>
                Undo last scan <span className="key">Ctrl+Z</span>
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void finishBatch()}>
                Finish batch <span className="key">F10</span>
              </button>
            </>
          ) : (
            <>
              {exportButton}
              <button
                type="button"
                className="btn btn-primary"
                disabled={cancelled || order.outstanding === 0}
                title={order.outstanding === 0 ? 'Every unit on this order is captured.' : undefined}
                onClick={() => void startBatch()}
              >
                Start batch {view.nextBatchNumber} <span className="key">F9</span>
              </button>
            </>
          )}
        </div>
      </section>

      {order.psPrivateNote && (
        <section className="border border-rule bg-surface px-5 py-3">
          <div className="caps mb-1">Private note</div>
          <p className="max-w-[100ch] whitespace-pre-wrap">{order.psPrivateNote}</p>
        </section>
      )}

      {/* Wide windows: lines on the left, scan panel on the right. Below 1300 CSS px (1366x768 at 125%,
          1920x1080 at 150%) the scan panel moves above the lines so neither covers the other. */}
      <div className="grid items-start gap-3 min-[1300px]:grid-cols-[minmax(0,1fr)_320px] min-[1500px]:grid-cols-[minmax(0,1fr)_380px]">
        <section className="order-2 overflow-x-auto border border-rule bg-surface min-[1300px]:order-none">
          <table className="ledger">
            <thead>
              <tr>
                <th className="w-[44px]">Alt</th>
                <th>Reference</th>
                <th>Product</th>
                <th className="num">Ordered</th>
                <th className="num">Serialised</th>
                <th className="num">No serial</th>
                <th className="num">This batch</th>
                <th className="num">Outstanding</th>
                <th>Status</th>
                <th>
                  <span className="sr-only">Count without serial</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <LineRow
                  key={l.lineId}
                  line={l}
                  n={i + 1}
                  thisBatch={view.thisBatchByLine[l.lineId] ?? 0}
                  active={l.lineId === activeLine}
                  locked={l.lineId === locked}
                  onPick={openBatch && !cancelled ? () => lockLine(i + 1) : null}
                  onCount={openBatch && !cancelled ? () => openCount(l.lineId) : null}
                />
              ))}
            </tbody>
          </table>
        </section>

        <aside className="order-1 grid grid-cols-2 items-start gap-3 min-[1300px]:order-none min-[1300px]:items-stretch min-[1300px]:flex min-[1300px]:flex-col">
          <div className="border-2 border-ink bg-surface p-4 min-[1300px]:max-[1499px]:p-3">
            <label htmlFor="scan" className="caps text-ink">
              Scan serial
            </label>
            <input
              id="scan"
              ref={scanRef}
              className="mt-1 block w-full border border-field bg-surface px-3 py-2 font-mono text-scan uppercase placeholder:normal-case focus:outline-3 focus:outline-lime"
              placeholder={openBatch ? 'Waiting for scanner' : 'Press F9 to start a batch'}
              autoComplete="off"
              spellCheck={false}
              disabled={!openBatch || cancelled}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={onScanKey}
              onPaste={() => {
                keyTimes.current = []
              }}
              onBlur={onScanBlur}
            />
          </div>

          {countingLine && (
            <form
              aria-label="Count without serial numbers"
              noValidate
              className="border-2 border-ink bg-surface p-4"
              onSubmit={(e) => {
                e.preventDefault()
                void saveCount()
              }}
            >
              <p className="font-semibold">
                <span className="font-mono">{countingLine.reference}</span> {countingLine.description}
              </p>
              <p className="text-muted">
                {countingLine.requiresSerial ? 'No serial number. ' : 'Supplied by quantity. '}
                {countingLine.outstanding} still to capture.
              </p>
              <label className="mt-2 flex items-center gap-2">
                <span className="caps text-ink">Units in this batch</span>
                <input
                  ref={countInput}
                  className="field w-[110px] text-right font-mono text-md"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={countingLine.outstanding}
                  value={countQty}
                  aria-invalid={countError ? true : undefined}
                  onChange={(e) => {
                    setCountQty(e.target.value)
                    setCountError(null)
                  }}
                />
              </label>
              {countError && <p className="mt-1 text-sm font-semibold text-problem">{countError}</p>}
              <div className="mt-3 flex gap-2">
                <button type="submit" className="btn btn-primary">
                  Save count <span className="key">Enter</span>
                </button>
                <button type="button" className="btn btn-secondary" onClick={closeCount}>
                  Cancel <span className="key">Esc</span>
                </button>
              </div>
            </form>
          )}

          {prompt && (
            <div role="alertdialog" aria-label="Pick a line" className="border-2 border-ink bg-surface p-4">
              <p className="font-semibold">
                <span className="font-mono">{prompt.serial}</span> fits more than one line. Press the number of the
                line.
              </p>
              <ol className="mt-2 flex flex-col">
                {prompt.choices.map((c, i) => (
                  <li key={c.lineId}>
                    <button
                      type="button"
                      className="grid w-full grid-cols-[28px_1fr_auto] gap-2 border-b border-rule-inner py-1.5 text-left"
                      onClick={() => prompt.resolve(c.lineId)}
                    >
                      <kbd className="font-mono font-semibold">{i + 1}</kbd>
                      <span>
                        <span className="font-mono">{c.reference}</span> {c.description}
                      </span>
                      <span className="text-muted">{c.outstanding} to scan</span>
                    </button>
                  </li>
                ))}
              </ol>
              <p className="mt-2 text-sm text-muted">Esc leaves the serial unsaved.</p>
            </div>
          )}

          {banner && (
            <Notice tone={banner.tone} className="text-md">
              <b className="font-bold">{banner.title}</b>
              {banner.serial && <span className="ml-2 font-mono font-semibold">{banner.serial}</span>}
              {banner.detail && <div className="text-base text-ink">{banner.detail}</div>}
            </Notice>
          )}

          <section className="col-start-2 row-span-4 row-start-1 border border-rule bg-surface">
            <div className="flex items-center border-b border-rule px-4 py-2">
              <h2 className="text-base font-bold">This batch, newest first</h2>
              <span className="ml-auto font-mono text-muted">{batchUnits}</span>
            </div>
            {feed.length === 0 ? (
              <p className="px-4 py-3 text-muted">{openBatch ? 'Nothing captured yet.' : 'No batch open.'}</p>
            ) : (
              <ol className="max-h-[180px] overflow-y-auto min-[1300px]:max-h-[420px]">
                {feed.map((f) => (
                  <li
                    key={f.key}
                    className={`flex items-center gap-2 border-b border-rule-inner px-4 py-1.5 last:border-b-0 ${
                      f.accepted && !f.check
                        ? ''
                        : f.tone === 'warning'
                          ? 'bg-warning-tint text-warning'
                          : 'bg-problem-tint text-problem'
                    }`}
                  >
                    {(!f.accepted || f.check) && <ToneShape tone={f.tone} size={12} />}
                    <span className="font-mono font-semibold">{f.serial}</span>
                    <span className={`ml-auto text-sm ${f.accepted && !f.check ? 'text-muted' : 'font-semibold'}`}>
                      {f.text}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <p className="text-sm text-muted">
            <Key>Enter</Key> accept scan · click a line or <Key>Alt+1..9</Key> pick line · <Key>Alt+0</Key> release line
            · <Key>Alt+N</Key> no serial number · <Key>Ctrl+Z</Key> undo · <Key>F10</Key> finish batch ·{' '}
            <Key>Ctrl+E</Key> export
          </p>
        </aside>
      </div>
    </div>
  )
}

function Meta({ label, mono, children }: { label: string; mono?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <dt className="caps">{label}</dt>
      <dd className={mono ? 'font-mono' : undefined}>{children}</dd>
    </div>
  )
}

function LineRow({
  line,
  n,
  thisBatch,
  active,
  locked,
  onPick,
  onCount
}: {
  line: LineProgress
  n: number
  thisBatch: number
  active: boolean
  locked: boolean
  /** Sends every scan to this line. Null when no batch is open. */
  onPick: (() => void) | null
  /** Opens "No serial number" for this line. Null when no batch is open. */
  onCount: (() => void) | null
}) {
  const done = line.outstanding === 0
  // A quantity-only line has nothing to scan: clicking it asks for the quantity instead.
  const pick = line.requiresSerial ? onPick : done ? null : onCount
  return (
    <tr
      className={`${active ? 'bg-line-active' : pick ? 'hover:bg-field-fill' : ''} ${pick ? 'cursor-pointer' : ''}`}
      onClick={pick ?? undefined}
    >
      <td className="font-mono">{n <= 9 ? n : ''}</td>
      <td className="font-mono font-semibold">
        {pick ? (
          <button
            type="button"
            className="text-left font-mono font-semibold underline decoration-rule underline-offset-4"
            aria-pressed={line.requiresSerial ? locked : undefined}
            aria-label={
              line.requiresSerial
                ? `Scan to ${line.reference} ${line.description}`
                : `Count ${line.reference} ${line.description}`
            }
            onClick={(e) => {
              e.stopPropagation()
              pick()
            }}
          >
            {line.reference}
          </button>
        ) : (
          line.reference
        )}
      </td>
      <td>
        {line.description}
        {!line.requiresSerial && <div className="text-sm text-muted">Quantity only: count it</div>}
        {active && line.requiresSerial && (
          <div className="text-sm font-semibold text-complete">
            {locked ? 'Scanning to this line until you click another' : 'Scanning to this line'}
          </div>
        )}
      </td>
      <td className="num font-mono">{line.ordered}</td>
      <td className="num font-mono">{line.requiresSerial ? line.serialised : ''}</td>
      <td className="num font-mono">{line.counted}</td>
      <td className="num font-mono">{thisBatch}</td>
      <td className="num font-mono font-semibold">{line.outstanding}</td>
      <td>
        <span
          className={`inline-flex items-center gap-1.5 font-semibold ${done ? 'text-complete' : 'text-outstanding'}`}
        >
          <ToneShape tone={done ? 'complete' : 'outstanding'} size={12} />
          {done ? 'Complete' : 'Outstanding'}
        </span>
      </td>
      <td>
        {onCount && !done && (
          <button
            type="button"
            className="btn btn-secondary whitespace-nowrap px-2 py-1 text-sm"
            aria-label={`${line.requiresSerial ? 'No serial number' : 'Count'}: ${line.reference} ${line.description}`}
            onClick={(e) => {
              e.stopPropagation()
              onCount()
            }}
          >
            {line.requiresSerial ? 'No serial number' : 'Count'}
          </button>
        )}
      </td>
    </tr>
  )
}
