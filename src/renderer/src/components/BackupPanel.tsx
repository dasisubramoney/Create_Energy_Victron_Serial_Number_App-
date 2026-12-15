import { useCallback, useEffect, useState } from 'react'
import { BACKUP_KEEP_DAYS, type BackupKind, type RestoreCandidate } from '@shared/backup'
import { formatDisplayTime } from '@shared/time'
import { errorText, useLoad } from '../lib/load'
import { Notice } from './Status'

const KIND: Record<BackupKind, string> = { auto: 'Daily', manual: 'Manual', safety: 'Safety copy' }

/** Set before the page reloads after a restore, read once after. */
const RESTORED_KEY = 'ce-restored'

const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-ZA')} ${n === 1 ? one : many}`

export function BackupPanel() {
  const load = useCallback(() => window.ce.backups.status(), [])
  const status = useLoad(load)
  const { reload } = status
  // The day's first backup runs a couple of seconds after the app opens: ask again once it is done.
  useEffect(() => {
    const later = setTimeout(reload, 5000)
    return () => clearTimeout(later)
  }, [reload])
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'complete' | 'problem'; text: string } | null>(() => {
    const restored = sessionStorage.getItem(RESTORED_KEY)
    if (!restored) return null
    sessionStorage.removeItem(RESTORED_KEY)
    return { tone: 'complete', text: restored }
  })
  const [candidate, setCandidate] = useState<RestoreCandidate | null>(null)

  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what)
    setMessage(null)
    try {
      await job()
    } catch (e) {
      setMessage({ tone: 'problem', text: errorText(e) })
      status.reload()
    } finally {
      setBusy(null)
    }
  }

  const backUp = () =>
    run('backup', async () => {
      const next = await window.ce.backups.now()
      status.set(next)
      setMessage({ tone: 'complete', text: `Backed up to ${next.lastFile ?? next.folder}.` })
    })

  const offer = (pick: () => Promise<RestoreCandidate | null>) =>
    run('inspect', async () => {
      if (candidate) await window.ce.backups.cancel(candidate.token)
      setCandidate(await pick())
    })

  const keep = async () => {
    if (candidate) await window.ce.backups.cancel(candidate.token)
    setCandidate(null)
  }

  const restore = (c: RestoreCandidate) =>
    run('restore', async () => {
      const r = await window.ce.backups.restore(c.token)
      sessionStorage.setItem(
        RESTORED_KEY,
        `Restored ${c.fileName}. The data from before the restore is kept as a safety copy: ${r.safetyCopy}`
      )
      window.location.reload()
    })

  const s = status.data
  return (
    <section className="border border-rule bg-surface" aria-labelledby="backups-heading">
      <h2 id="backups-heading" className="border-b border-rule px-4 py-2 text-base font-bold">
        Backups
      </h2>
      <div className="flex flex-col gap-3 px-4 py-3">
        <p className="max-w-[70ch]">
          The app backs up this PC&apos;s data the first time it opens each day and keeps backups for {BACKUP_KEEP_DAYS}{' '}
          days. Keep them in a folder that is copied off this PC, such as a OneDrive folder.
        </p>
        {status.error && <Notice tone="problem">{status.error}</Notice>}
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        {s?.usingDefault && (
          <Notice tone="warning">
            Backups are in the app&apos;s own folder, on the same disk as the data. Choose a OneDrive folder, so a
            failed disk does not take the backups with it.
          </Notice>
        )}
        {s?.folderMissing && (
          <Notice tone="problem">
            The backup folder cannot be reached. Check the drive or OneDrive, or choose another folder.
          </Notice>
        )}
        {s?.lastError && (
          <Notice tone="problem">
            {s.lastError} ({formatDisplayTime(s.lastErrorAt ?? '')})
          </Notice>
        )}

        {s && (
          <dl>
            <div className="grid grid-cols-[160px_1fr] gap-3 border-b border-rule-inner py-1.5">
              <dt className="text-muted">Backup folder</dt>
              <dd className="min-w-0">
                <span className="font-mono break-all">{s.folder}</span>
                <span className="mt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy !== null}
                    onClick={() => void run('folder', async () => status.set(await window.ce.backups.chooseFolder()))}
                  >
                    Choose folder
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy !== null || s.folderMissing}
                    onClick={() => void run('show', () => window.ce.backups.showFolder())}
                  >
                    Show in Explorer
                  </button>
                  {!s.usingDefault && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy !== null}
                      onClick={() =>
                        void run('folder', async () => status.set(await window.ce.backups.useDefaultFolder()))
                      }
                    >
                      Use the app&apos;s folder
                    </button>
                  )}
                </span>
              </dd>
            </div>
            <div className="grid grid-cols-[160px_1fr] gap-3 py-1.5">
              <dt className="text-muted">Last backup</dt>
              <dd>{s.lastAt ? formatDisplayTime(s.lastAt) : 'None yet'}</dd>
            </div>
          </dl>
        )}

        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void backUp()}>
            {busy === 'backup' ? 'Backing up' : 'Back up now'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy !== null}
            onClick={() => void offer(() => window.ce.backups.chooseFile())}
          >
            Restore from a file
          </button>
        </div>

        {candidate && (
          <div role="alertdialog" aria-label="Restore a backup" className="border-2 border-ink p-4">
            <p className="text-md font-bold">
              Restore the backup
              {candidate.takenAt ? ` from ${formatDisplayTime(candidate.takenAt)}` : ` ${candidate.fileName}`}?
            </p>
            <p className="mt-1">
              It holds {plural(candidate.orders, 'order', 'orders')} and{' '}
              {plural(candidate.serials, 'serial', 'serials')}.
              {candidate.lastActivityAt
                ? ` The last unit captured in it was on ${formatDisplayTime(candidate.lastActivityAt)}.`
                : ' Nothing was captured in it yet.'}
            </p>
            {!candidate.samePc && (
              <Notice tone="warning" className="mt-2">
                This backup was made on another PC
                {candidate.pcName
                  ? ` (${candidate.pcName}${candidate.pcCode ? `, code ${candidate.pcCode}` : ''})`
                  : ''}
                . Its orders and serials will replace this PC&apos;s. This PC keeps its own name, code and id.
              </Notice>
            )}
            <p className="mt-2">
              Everything on this PC now is replaced by the backup. A safety copy of the current data is saved to the
              backup folder first.
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => void restore(candidate)}
              >
                {busy === 'restore' ? 'Restoring' : 'Restore this backup'}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void keep()}>
                Keep current data
              </button>
            </div>
          </div>
        )}

        {s && s.backups.length > 0 && (
          <table className="ledger">
            <thead>
              <tr>
                <th>Taken</th>
                <th>Kind</th>
                <th>PC</th>
                <th className="num">Size</th>
                <th>
                  <span className="sr-only">Restore</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {s.backups.map((b) => (
                <tr key={b.fileName}>
                  <td>{formatDisplayTime(b.takenAt)}</td>
                  <td>{KIND[b.kind]}</td>
                  <td className="font-mono">{b.pcCode}</td>
                  <td className="num font-mono">{size(b.bytes)}</td>
                  <td>
                    <button
                      type="button"
                      className="text-ink underline"
                      disabled={busy !== null}
                      aria-label={`Restore the backup from ${formatDisplayTime(b.takenAt)}`}
                      onClick={() => void offer(() => window.ce.backups.inspect(b.fileName))}
                    >
                      Restore
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {s && s.backups.length === 0 && !s.folderMissing && (
          <p className="text-muted">No backups in this folder yet.</p>
        )}
      </div>
    </section>
  )
}
