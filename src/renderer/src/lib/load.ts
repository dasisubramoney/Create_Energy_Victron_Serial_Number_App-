import { useCallback, useEffect, useState } from 'react'

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Runs load() whenever it changes or reload() is called. Pass a load made with useCallback.
 * set() replaces the data with a fresher copy, for example the one a save returned.
 */
export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    load().then(
      (data) => {
        if (live) setState({ data, error: null })
      },
      (e: unknown) => {
        if (live) setState((s) => ({ data: s.data, error: errorText(e) }))
      }
    )
    return () => {
      live = false
    }
  }, [load, tick])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  const set = useCallback((data: T) => setState({ data, error: null }), [])
  return { ...state, reload, set }
}

/** The value, once it has stopped changing for ms. */
export function useDebounced<T>(value: T, ms = 200): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return settled
}

/** "order 7561", the order's reference, or "manual order". Matches orderLabel in main. */
export function orderName(o: { psOrderId: string | null; psReference: string | null }): string {
  if (o.psOrderId) return `Order ${o.psOrderId}`
  if (o.psReference) return `Order ${o.psReference}`
  return 'Manual order'
}
