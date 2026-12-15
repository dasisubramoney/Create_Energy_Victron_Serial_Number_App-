import type { ReactNode } from 'react'
import type { OrderStatus } from '@shared/domain'

export type Tone = 'complete' | 'outstanding' | 'problem' | 'warning' | 'muted'

/** Shapes carry the meaning as well as colour: tick, half circle, cross, triangle, ring. */
export function ToneShape({ tone, size = 14 }: { tone: Tone; size?: number }) {
  const stroke = `var(--color-${tone === 'muted' ? 'muted' : tone})`
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" className="flex-none">
      {tone === 'complete' && (
        <>
          <circle cx="9" cy="9" r="8" fill={stroke} />
          <path d="M5 9.5l2.6 2.5L13 6.5" fill="none" stroke="#FFFFFF" strokeWidth="2" />
        </>
      )}
      {tone === 'outstanding' && (
        <>
          <circle cx="9" cy="9" r="7.2" fill="none" stroke={stroke} strokeWidth="1.8" />
          <path d="M9 1.8a7.2 7.2 0 0 1 0 14.4z" fill={stroke} />
        </>
      )}
      {tone === 'problem' && (
        <>
          <circle cx="9" cy="9" r="8" fill={stroke} />
          <path d="M5.8 5.8l6.4 6.4M12.2 5.8l-6.4 6.4" stroke="#FFFFFF" strokeWidth="2" />
        </>
      )}
      {tone === 'warning' && (
        <>
          <path d="M9 1.5l8 14.5H1z" fill={stroke} />
          <path d="M9 6.5v4.5M9 12.6v1.6" stroke="#FFFFFF" strokeWidth="1.8" />
        </>
      )}
      {tone === 'muted' && <circle cx="9" cy="9" r="7" fill="none" stroke={stroke} strokeWidth="1.8" />}
    </svg>
  )
}

const STATUS_TONE: Record<OrderStatus, Tone> = {
  Open: 'outstanding',
  'Part serialised': 'outstanding',
  'Fully serialised': 'complete',
  Cancelled: 'muted'
}

const TEXT: Record<Tone, string> = {
  complete: 'text-complete',
  outstanding: 'text-outstanding',
  problem: 'text-problem',
  warning: 'text-warning',
  muted: 'text-muted'
}

const TINT: Record<Tone, string> = {
  complete: 'bg-complete-tint',
  outstanding: 'bg-outstanding-tint',
  problem: 'bg-problem-tint',
  warning: 'bg-warning-tint',
  muted: 'bg-surface border border-rule'
}

export function StatusBadge({ status, children }: { status: OrderStatus; children?: ReactNode }) {
  const tone = STATUS_TONE[status]
  return (
    <span className={`inline-flex items-center gap-1.5 font-semibold ${TEXT[tone]}`}>
      <ToneShape tone={tone} size={12} />
      {children ?? status}
    </span>
  )
}

export function StatusChip({ status, children }: { status: OrderStatus; children: ReactNode }) {
  const tone = STATUS_TONE[status]
  return (
    <div className={`flex items-center gap-2 px-3 py-1.5 font-semibold ${TEXT[tone]} ${TINT[tone]}`}>
      <ToneShape tone={tone} size={12} />
      {children}
    </div>
  )
}

/** A message banner. role is alert for problems so screen readers announce them at once. */
export function Notice({ tone, children, className = '' }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <div
      role={tone === 'problem' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 px-3 py-2.5 ${TINT[tone]} ${TEXT[tone]} ${className}`}
    >
      <span className="mt-0.5">
        <ToneShape tone={tone} size={18} />
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** "Part serialised: 19 outstanding". The text always carries the status, never colour alone. */
export function statusText(o: { status: OrderStatus; outstanding: number }): string {
  if (o.status === 'Fully serialised' || o.status === 'Cancelled') return o.status
  return `${o.status}: ${o.outstanding} outstanding`
}
