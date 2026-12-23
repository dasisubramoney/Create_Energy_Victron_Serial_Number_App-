// Backup files: naming, writing, checking, listing and pruning. No Electron here, so it is unit tested.
import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { BACKUP_KEEP_DAYS, type BackupFile, type BackupKind } from '@shared/backup'
import { DISPLAY_TIME_ZONE } from '@shared/time'
import { integrityCheck } from '../db/connection'
import { currentSchemaVersion } from '../db/migrate'

/** ce-serials_ST1_2026-12-15_093012_auto.sqlite: PC code, then South African date and time. */
export const BACKUP_NAME =
  /^ce-serials_([A-Z0-9]{2,6})_(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})(\d{2})(?:_\d+)?_(auto|manual|safety)\.sqlite$/

const stampFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: DISPLAY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
})

function stamp(isoUtc: string): { date: string; time: string } {
  const p = Object.fromEntries(stampFormat.formatToParts(new Date(isoUtc)).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}${p.minute}${p.second}` }
}

export function backupFileName(pcCode: string, nowIso: string, kind: BackupKind): string {
  const { date, time } = stamp(nowIso)
  return `ce-serials_${pcCode}_${date}_${time}_${kind}.sqlite`
}

/** Reads a backup file name. Anything else in the folder is not a backup and is left alone. */
export function parseBackupName(fileName: string): Omit<BackupFile, 'bytes'> | null {
  const m = BACKUP_NAME.exec(fileName)
  if (!m) return null
  const [, pcCode, date, hh, mm, ss, kind] = m
  // South Africa has no daylight saving: always UTC+2.
  const takenAt = new Date(`${date}T${hh}:${mm}:${ss}+02:00`).toISOString()
  return { fileName, pcCode: pcCode!, takenAt, kind: kind as BackupKind }
}

/** A name not taken yet in the folder: two backups in the same second get _2, _3 before the kind. */
function freeName(folder: string, name: string): string {
  if (!existsSync(join(folder, name))) return name
  for (let n = 2; ; n++) {
    const candidate = name.replace(/_(auto|manual|safety)\.sqlite$/, (s) => s.replace('_', `_${n}_`))
    if (!existsSync(join(folder, candidate))) return candidate
  }
}

/**
 * Makes the file a standalone single file (no -wal beside it) and checks it. Throws if the
 * check fails. Returns the schema version.
 */
function removeSidecars(path: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try {
      rmSync(`${path}${suffix}`, { force: true, maxRetries: 5, retryDelay: 100 })
    } catch {
      // Still held after the retries: harmless, and the next backup tries again under its own name.
    }
  }
}

export function sealAndCheck(path: string): number {
  const copy = new Database(path, { fileMustExist: true })
  try {
    copy.pragma('journal_mode = DELETE')
    const check = integrityCheck(copy)
    if (!check.ok) throw new Error(`The copy failed its check (${check.detail}).`)
    return currentSchemaVersion(copy)
  } finally {
    copy.close()
  }
}

/**
 * Backs up the open database with SQLite's online backup API, which takes a consistent copy while
 * the app keeps working. The copy is written to a .part file, checked, then renamed, so a file
 * with the backup name is always complete.
 */
export async function writeBackup(db: Database.Database, folder: string, name: string): Promise<string> {
  mkdirSync(folder, { recursive: true })
  const finalName = freeName(folder, name)
  const part = join(folder, `${finalName}.part`)
  try {
    await db.backup(part)
    sealAndCheck(part)
    renameSync(part, join(folder, finalName))
  } catch (error) {
    rmSync(part, { force: true })
    removeSidecars(part)
    throw error
  }
  // SQLite deletes these when the copy is sealed, but a virus scan can hold one open for a moment and the
  // delete then fails quietly. They do not match the backup names, so pruning would never clear them.
  removeSidecars(part)
  return join(folder, finalName)
}

/**
 * The safety copy taken before a restore. A database that failed its check may not back up
 * through SQLite, so it is then copied file by file, damage and all, for a specialist to look at.
 */
export async function writeSafetyCopy(
  db: Database.Database,
  databasePath: string,
  folder: string,
  name: string
): Promise<string> {
  try {
    return await writeBackup(db, folder, name)
  } catch {
    mkdirSync(folder, { recursive: true })
    const target = join(folder, freeName(folder, name))
    copyFileSync(databasePath, target)
    if (existsSync(`${databasePath}-wal`)) copyFileSync(`${databasePath}-wal`, `${target}-wal`)
    return target
  }
}

export function listBackups(folder: string): BackupFile[] {
  if (!existsSync(folder)) return []
  const files: BackupFile[] = []
  for (const name of readdirSync(folder)) {
    const parsed = parseBackupName(name)
    if (!parsed) continue
    try {
      files.push({ ...parsed, bytes: statSync(join(folder, name)).size })
    } catch {
      // Removed while listing (another PC sharing the folder pruned it).
    }
  }
  return files.sort((a, b) => (a.takenAt < b.takenAt ? 1 : a.takenAt > b.takenAt ? -1 : 0))
}

/**
 * Deletes backups older than the keep period. Only files named as backups are touched. The newest
 * backup of each PC is always kept, however old, so a PC left off for weeks still has one.
 */
export function pruneBackups(folder: string, nowIso: string, keepDays = BACKUP_KEEP_DAYS): string[] {
  const cutoff = Date.parse(nowIso) - keepDays * 24 * 60 * 60 * 1000
  const newestPerPc = new Set<string>()
  const removed: string[] = []
  for (const b of listBackups(folder)) {
    if (!newestPerPc.has(b.pcCode)) {
      newestPerPc.add(b.pcCode)
      continue
    }
    if (Date.parse(b.takenAt) < cutoff) {
      rmSync(join(folder, b.fileName), { force: true })
      rmSync(join(folder, `${b.fileName}-wal`), { force: true })
      removed.push(b.fileName)
    }
  }
  return removed
}

export interface BackupContents {
  schemaVersion: number
  pcId: string | null
  pcName: string | null
  pcCode: string | null
  orders: number
  serials: number
  lastActivityAt: string | null
}

const tableExists = (db: Database.Database, name: string) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))

/** What a backup holds, for the restore question. Older schemas are read as far as they go. */
export function readContents(path: string): BackupContents {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    if (!tableExists(db, 'settings') || !tableExists(db, 'orders')) {
      throw new Error('This file is not a Create Energy Serials database.')
    }
    const setting = (key: string): string | null => {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
      if (!row) return null
      const value: unknown = JSON.parse(row.value)
      return typeof value === 'string' ? value : null
    }
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n
    const times = [
      tableExists(db, 'serial_numbers') ? 'SELECT MAX(scanned_at) AS t FROM serial_numbers' : null,
      tableExists(db, 'counted_units') ? 'SELECT MAX(counted_at) AS t FROM counted_units' : null
    ]
      .filter((q): q is string => q !== null)
      .map((q) => (db.prepare(q).get() as { t: string | null }).t)
      .filter((t): t is string => t !== null)
      .sort()
    return {
      schemaVersion: currentSchemaVersion(db),
      pcId: setting('pc_id'),
      pcName: setting('pc_name'),
      pcCode: setting('pc_code'),
      orders: count('SELECT COUNT(*) AS n FROM orders'),
      serials: tableExists(db, 'serial_numbers')
        ? count('SELECT COUNT(*) AS n FROM serial_numbers WHERE voided_at IS NULL')
        : 0,
      lastActivityAt: times.at(-1) ?? null
    }
  } finally {
    db.close()
  }
}

/**
 * Copies a chosen backup into the app's own folder and checks the copy, so the original is never
 * opened or changed. Returns the checked copy and what it holds.
 */
export function stageBackup(
  source: string,
  workFolder: string,
  token: string,
  latestSchema: number
): { path: string; contents: BackupContents } {
  mkdirSync(workFolder, { recursive: true })
  const path = join(workFolder, `${token}.sqlite`)
  try {
    copyFileSync(source, path)
    // A raw safety copy may have its -wal beside it; bring it along so nothing in it is lost.
    if (existsSync(`${source}-wal`)) copyFileSync(`${source}-wal`, `${path}-wal`)
    try {
      sealAndCheck(path)
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      throw new Error(
        /not a database|file is encrypted/i.test(text)
          ? `${basename(source)} is not a Create Energy Serials backup.`
          : `${basename(source)} cannot be restored: ${text}`,
        { cause: error }
      )
    }
    const contents = readContents(path)
    if (contents.schemaVersion > latestSchema) {
      throw new Error(
        `${basename(source)} was made by a newer version of the app (schema ${contents.schemaVersion}). Install that version first.`
      )
    }
    return { path, contents }
  } catch (error) {
    removeDatabaseFiles(path)
    throw error
  }
}

export function removeDatabaseFiles(path: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${path}${suffix}`, { force: true })
}

/**
 * Puts a staged backup in place of the database file. The database must be closed. The old file
 * is moved aside first and put back if the move fails.
 */
export function swapInBackup(staged: string, databasePath: string): void {
  const aside = `${databasePath}.replaced`
  removeDatabaseFiles(aside)
  renameSync(databasePath, aside)
  try {
    rmSync(`${databasePath}-wal`, { force: true })
    rmSync(`${databasePath}-shm`, { force: true })
    renameSync(staged, databasePath)
  } catch (error) {
    if (!existsSync(databasePath)) renameSync(aside, databasePath)
    throw error
  }
  removeDatabaseFiles(aside)
}
