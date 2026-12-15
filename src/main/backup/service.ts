// Backups and restore for this PC. The folder choice and the last result live in a small file beside
// the database, not in it, so they survive a restore and can be read when the database is damaged.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BackupKind, BackupStatus, RestoreCandidate } from '@shared/backup'
import type { PcSettings } from '@shared/ipc'
import { toDateInput } from '@shared/time'
import { openDatabase, type OpenedDatabase } from '../db/connection'
import {
  backupFileName,
  listBackups,
  parseBackupName,
  pruneBackups,
  removeDatabaseFiles,
  stageBackup,
  swapInBackup,
  writeBackup,
  writeSafetyCopy
} from './files'

interface BackupConfig {
  /** Empty: the Backups folder inside the app's data folder. */
  folder: string
  lastAt: string | null
  lastFile: string | null
  lastError: string | null
  lastErrorAt: string | null
}

const EMPTY: BackupConfig = { folder: '', lastAt: null, lastFile: null, lastError: null, lastErrorAt: null }
const STAGED_MINUTES = 15

export interface BackupServiceOptions {
  userData: string
  databasePath: string
  /** The open database. Replaced by restore. */
  opened: OpenedDatabase
  pcCode: () => string
  pcId: () => string | null
  /** This PC's own identity, read before a restore. Null if the database cannot give it. */
  identity: () => PcSettings | null
  /** Called after a restore, with the database open again: puts that identity back. */
  afterRestore: (identity: PcSettings | null) => void
  latestSchema: number
  now: () => string
}

export class BackupService {
  private readonly configPath: string
  private readonly workFolder: string
  private readonly staged = new Map<string, { path: string; candidate: RestoreCandidate; expires: number }>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly o: BackupServiceOptions) {
    this.configPath = join(o.userData, 'backup-settings.json')
    this.workFolder = join(o.userData, 'restore-staging')
    // Left over from a restore that was never finished.
    rmSync(this.workFolder, { recursive: true, force: true })
  }

  get defaultFolder(): string {
    return join(this.o.userData, 'Backups')
  }

  private config(): BackupConfig {
    try {
      return { ...EMPTY, ...(JSON.parse(readFileSync(this.configPath, 'utf8')) as Partial<BackupConfig>) }
    } catch {
      return { ...EMPTY }
    }
  }

  private save(change: Partial<BackupConfig>): void {
    const next = { ...this.config(), ...change }
    const part = `${this.configPath}.part`
    writeFileSync(part, JSON.stringify(next, null, 2))
    renameSync(part, this.configPath)
  }

  folder(): string {
    return this.config().folder || this.defaultFolder
  }

  setFolder(folder: string): BackupStatus {
    this.save({ folder: folder === this.defaultFolder ? '' : folder })
    return this.status()
  }

  status(): BackupStatus {
    const c = this.config()
    const folder = this.folder()
    const folderMissing = c.folder !== '' && !existsSync(folder)
    const failedSince = c.lastErrorAt && (!c.lastAt || c.lastErrorAt > c.lastAt)
    return {
      folder,
      usingDefault: c.folder === '',
      folderMissing,
      lastAt: c.lastAt,
      lastFile: c.lastFile,
      lastError: failedSince ? c.lastError : null,
      lastErrorAt: failedSince ? c.lastErrorAt : null,
      backups: folderMissing ? [] : listBackups(folder)
    }
  }

  /** One backup or restore at a time. */
  private serially<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job)
    this.queue = next.catch(() => undefined)
    return next
  }

  backupNow(kind: Exclude<BackupKind, 'safety'> = 'manual'): Promise<BackupStatus> {
    return this.serially(async () => {
      if (!this.o.opened.check.ok) {
        throw new Error('The database failed its check, so it is not backed up. Restore it from a backup instead.')
      }
      const folder = this.folder()
      if (this.config().folder !== '' && !existsSync(folder)) {
        return this.fail(
          `The backup folder cannot be reached: ${folder}. Check the drive or OneDrive, or choose another folder.`
        )
      }
      const now = this.o.now()
      try {
        const path = await writeBackup(this.o.opened.db, folder, backupFileName(this.o.pcCode(), now, kind))
        this.save({ lastAt: now, lastFile: path, lastError: null, lastErrorAt: null })
        pruneBackups(folder, now)
      } catch (error) {
        return this.fail(`The backup was not made: ${error instanceof Error ? error.message : String(error)}`)
      }
      return this.status()
    })
  }

  private fail(message: string): never {
    this.save({ lastError: message, lastErrorAt: this.o.now() })
    throw new Error(message)
  }

  /** On first open of the day (South African date): one automatic backup. */
  async dailyIfDue(): Promise<boolean> {
    if (!this.o.opened.check.ok) return false
    const last = this.config().lastAt
    if (last && toDateInput(last) === toDateInput(this.o.now())) return false
    try {
      await this.backupNow('auto')
      return true
    } catch {
      // Recorded by backupNow and shown in the app.
      return false
    }
  }

  private dropExpired(): void {
    const now = Date.now()
    for (const [token, s] of this.staged) {
      if (s.expires < now) {
        removeDatabaseFiles(s.path)
        this.staged.delete(token)
      }
    }
  }

  /** Copies and checks a backup, and says what it holds. Nothing is changed yet. */
  inspect(source: string): RestoreCandidate {
    this.dropExpired()
    const token = randomUUID()
    const { path, contents } = stageBackup(source, this.workFolder, token, this.o.latestSchema)
    const fileName = source.split(/[\\/]/).pop() ?? source
    const thisPc = this.o.pcId()
    const candidate: RestoreCandidate = {
      token,
      fileName,
      takenAt: parseBackupName(fileName)?.takenAt ?? null,
      pcId: contents.pcId,
      pcName: contents.pcName,
      pcCode: contents.pcCode,
      samePc: thisPc !== null && contents.pcId === thisPc,
      schemaVersion: contents.schemaVersion,
      orders: contents.orders,
      serials: contents.serials,
      lastActivityAt: contents.lastActivityAt
    }
    this.staged.set(token, { path, candidate, expires: Date.now() + STAGED_MINUTES * 60_000 })
    return candidate
  }

  /** A backup in the backup folder, by name only: the renderer never gives a path. */
  inspectListed(fileName: string): RestoreCandidate {
    if (!parseBackupName(fileName)) throw new Error('That is not a backup file name.')
    const path = join(this.folder(), fileName)
    if (!existsSync(path)) throw new Error(`${fileName} is no longer in the backup folder.`)
    return this.inspect(path)
  }

  cancel(token: string): void {
    const s = this.staged.get(token)
    if (s) removeDatabaseFiles(s.path)
    this.staged.delete(token)
  }

  /**
   * Replaces this PC's data with a checked backup. A safety copy of the current data is written to
   * the backup folder first; if that fails, nothing is changed. The database is then closed,
   * swapped and opened again, with its check and migrations, and `opened` is updated in place.
   */
  restore(token: string): Promise<{ safetyCopy: string }> {
    return this.serially(async () => {
      this.dropExpired()
      const s = this.staged.get(token)
      if (!s) throw new Error('This restore has expired. Choose the backup again.')
      const opened = this.o.opened
      const now = this.o.now()
      const folder = this.folder()
      const identity = this.o.identity()
      // A damaged database may not give its PC code; the safety copy is still made.
      const pcCode = identity?.pcCode ?? 'XX'
      let safetyCopy: string
      try {
        mkdirSync(folder, { recursive: true })
        safetyCopy = await writeSafetyCopy(
          opened.db,
          this.o.databasePath,
          folder,
          backupFileName(pcCode, now, 'safety')
        )
      } catch (error) {
        throw new Error(
          `Nothing was restored: the safety copy of the current data could not be written to ${folder}. ${
            error instanceof Error ? error.message : String(error)
          }`,
          { cause: error }
        )
      }

      opened.db.close()
      let swapError: unknown = null
      try {
        swapInBackup(s.path, this.o.databasePath)
      } catch (error) {
        swapError = error
        removeDatabaseFiles(s.path)
      }
      this.staged.delete(token)
      try {
        Object.assign(opened, openDatabase(this.o.databasePath))
      } catch (error) {
        throw new Error(
          `The database could not be opened again: ${error instanceof Error ? error.message : String(error)}. Close and restart the app. The safety copy is ${safetyCopy}.`,
          { cause: error }
        )
      }
      if (swapError) {
        throw new Error(
          `Nothing was restored: ${swapError instanceof Error ? swapError.message : String(swapError)}. The current data is unchanged.`,
          { cause: swapError }
        )
      }
      if (opened.check.ok) this.o.afterRestore(identity)
      return { safetyCopy }
    })
  }
}
