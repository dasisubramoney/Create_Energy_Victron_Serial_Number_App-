import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { AppInfo, PcSettings } from '@shared/ipc'
import type { PcSettingsUpdate } from '@shared/schemas/settings'

interface PcState {
  info: AppInfo | null
  settings: PcSettings | null
  loadError: string | null
  saveSettings: (update: PcSettingsUpdate) => Promise<void>
}

const PcContext = createContext<PcState | null>(null)

export function PcProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [settings, setSettings] = useState<PcSettings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.ce.app
      .info()
      .then(async (appInfo) => {
        if (cancelled) return
        setInfo(appInfo)
        if (appInfo.databaseCheck.ok) {
          const pc = await window.ce.settings.get()
          if (!cancelled) setSettings(pc)
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const saveSettings = useCallback(async (update: PcSettingsUpdate) => {
    setSettings(await window.ce.settings.update(update))
  }, [])

  return <PcContext.Provider value={{ info, settings, loadError, saveSettings }}>{children}</PcContext.Provider>
}

export function usePc(): PcState {
  const state = useContext(PcContext)
  if (!state) throw new Error('usePc must be used inside PcProvider')
  return state
}
