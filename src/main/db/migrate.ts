import type Database from 'better-sqlite3'

export interface Migration {
  version: number
  name: string
  sql: string
}

const FILE_PATTERN = /(\d{4})_([a-z0-9_]+)\.sql$/

/** Turns `{ './migrations/0001_initial.sql': '...' }` into a sorted, gap-free list. */
export function parseMigrationFiles(files: Record<string, string>): Migration[] {
  const migrations = Object.entries(files).map(([path, sql]) => {
    const match = FILE_PATTERN.exec(path)
    if (!match) throw new Error(`Migration file name must look like 0001_name.sql: ${path}`)
    return { version: Number(match[1]), name: match[2]!, sql }
  })
  migrations.sort((a, b) => a.version - b.version)
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new Error(`Migrations must be numbered 1, 2, 3 without gaps; found ${m.version} at position ${i + 1}`)
    }
  })
  return migrations
}

export function currentSchemaVersion(db: Database.Database): number {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get()
  if (!exists) return 0
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null }
  return row.v ?? 0
}

/**
 * Applies every pending migration in one transaction: either the database moves to the
 * latest version or it stays exactly as it was.
 */
export function runMigrations(db: Database.Database, migrations: Migration[], now: () => string): number[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version     INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    applied_at  TEXT NOT NULL
  ) STRICT`)

  const current = currentSchemaVersion(db)
  const latest = migrations.at(-1)?.version ?? 0
  if (current > latest) {
    throw new Error(
      `This database is at schema version ${current}, but this copy of the app only knows up to ${latest}. Install the newer version of Create Energy Serials.`
    )
  }

  const pending = migrations.filter((m) => m.version > current)
  if (pending.length === 0) return []

  const record = db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
  db.transaction(() => {
    for (const m of pending) {
      db.exec(m.sql)
      record.run(m.version, m.name, now())
    }
  })()
  return pending.map((m) => m.version)
}
