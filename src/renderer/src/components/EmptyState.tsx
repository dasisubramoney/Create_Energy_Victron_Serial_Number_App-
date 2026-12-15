import type { ReactNode } from 'react'

/** Says what to do next. No illustration, no icon. */
export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="max-w-[60ch] border border-rule bg-surface px-4 py-3 text-md">{children}</p>
}

export function Key({ children }: { children: ReactNode }) {
  return <kbd className="font-mono text-ink">{children}</kbd>
}
