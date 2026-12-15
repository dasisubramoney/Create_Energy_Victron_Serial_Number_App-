import Database from 'better-sqlite3'
import type { DatabaseCheck } from '@shared/ipc'
import { nowUtcIso } from '@shared/time'
import { bundledMigrations } from './bundled-migrations'
import { currentSchemaVersion, runMigrations, type Migration } from './migrate'

export interface OpenedDatabase {
  db: Database.Database
  check: DatabaseCheck
  schemaVersion: number
}

export function configure(db: Database.Database): void {
  db.pragma('journal_mode = WAL')
  // FULL: a committed scan survives a power cut, not only an app crash.
  db.pragma('synchronous = FULL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
}

export function integrityCheck(db: Database.Database): DatabaseCheck {
  const rows = db.pragma('integrity_check') as { integrity_check: string }[]
  const messages = rows.map((r) => r.integrity_check)
  const ok = messages.length === 1 && messages[0] === 'ok'
  return { ok, detail: ok ? 'ok' : messages.slice(0, 5).join('; ') }
}

/**
 * Opens the database, checks it, and brings the schema up to date.
 * A database that fails its check, or cannot be read at all, is opened but not migrated, so
 * nothing is written to it before the user restores from a backup.
 */
export function openDatabase(file: string, migrations: Migration[] = bundledMigrations): OpenedDatabase {
  const db = new Database(file)
  let check: DatabaseCheck
  try {
    configure(db)
    check = integrityCheck(db)
  } catch (error) {
    // Too damaged to read at all ("file is not a database"). The app still opens, with writes
    // blocked, so the user can restore a backup from Settings.
    check = { ok: false, detail: error instanceof Error ? error.message : String(error) }
  }
  if (check.ok) runMigrations(db, migrations, nowUtcIso)
  let schemaVersion = 0
  try {
    schemaVersion = currentSchemaVersion(db)
  } catch {
    // Unreadable: reported through the check.
  }
  return { db, check, schemaVersion }
}
