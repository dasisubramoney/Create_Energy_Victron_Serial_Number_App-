import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import logo from '../assets/create-energy-logo.png'
import { usePc } from '../state/pc'
import { PulseRule } from './PulseRule'

const SECTIONS = [
  { to: '/orders', label: 'Orders' },
  { to: '/serialise', label: 'Serialise' },
  { to: '/products', label: 'Products' },
  { to: '/settings', label: 'Settings' }
]

function navClass({ isActive }: { isActive: boolean }): string {
  const base = 'flex items-center px-3 text-base no-underline'
  return isActive
    ? `${base} font-semibold text-ink shadow-[inset_0_-4px_0_var(--color-lime)]`
    : `${base} text-muted hover:text-ink`
}

function WhoIsCapturing() {
  const { settings } = usePc()
  if (!settings) return null
  return (
    <div className="text-sm text-muted">
      {settings.userName ? (
        <>
          Capturing as <b className="font-semibold text-ink">{settings.userName}</b> on {settings.pcName}
        </>
      ) : (
        <Link to="/settings" className="text-ink underline">
          Set your name in Settings before capturing serials
        </Link>
      )}
    </div>
  )
}

function DatabaseProblem() {
  const { info, loadError } = usePc()
  const message = loadError
    ? `The app could not read its data: ${loadError}`
    : info && !info.databaseCheck.ok
      ? `The database failed its check (${info.databaseCheck.detail}). Do not capture serials until it is restored from a backup.`
      : null
  if (!message) return null
  return (
    <div role="alert" className="bg-problem-tint px-6 py-2 font-semibold text-problem">
      {message}{' '}
      {info && !info.databaseCheck.ok && (
        <Link to="/settings" className="text-problem underline">
          Restore from a backup in Settings
        </Link>
      )}
    </div>
  )
}

/** The daily backup failed, or the backup folder is gone. Shown until a backup works again. */
function BackupProblem() {
  const [problem, setProblem] = useState<string | null>(null)
  const location = useLocation()
  useEffect(() => {
    let cancelled = false
    // Asked again on every screen change, and a few seconds after start for the daily backup.
    const ask = () =>
      window.ce.backups
        .status()
        .then((s) => {
          if (cancelled) return
          setProblem(s.lastError ?? (s.folderMissing ? `The backup folder cannot be reached: ${s.folder}.` : null))
        })
        .catch(() => undefined)
    void ask()
    const later = setTimeout(() => void ask(), 6000)
    return () => {
      cancelled = true
      clearTimeout(later)
    }
  }, [location.pathname])
  if (!problem) return null
  return (
    <div role="status" className="flex flex-wrap gap-x-2 bg-warning-tint px-6 py-2 font-semibold text-warning">
      <span>{problem}</span>
      <Link to="/settings" className="text-warning underline">
        Backups in Settings
      </Link>
    </div>
  )
}

export function Shell() {
  return (
    <div className="flex min-h-full flex-col">
      <header className="flex min-h-14 flex-wrap items-stretch gap-x-7 bg-surface px-6">
        <img src={logo} alt="Create Energy" className="block h-[46px] w-auto self-center" />
        <nav aria-label="Sections" className="flex gap-0.5">
          {SECTIONS.map((s) => (
            <NavLink key={s.to} to={s.to} className={navClass}>
              {s.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center">
          <WhoIsCapturing />
        </div>
      </header>
      <PulseRule />
      <DatabaseProblem />
      <BackupProblem />
      <main className="flex-1 px-6 pt-4 pb-6">
        <Outlet />
      </main>
    </div>
  )
}
