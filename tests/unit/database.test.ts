import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bundledMigrations } from '../../src/main/db/bundled-migrations'
import { configure, openDatabase } from '../../src/main/db/connection'
import { currentSchemaVersion, parseMigrationFiles, runMigrations } from '../../src/main/db/migrate'
import { ensurePcIdentity, getPcSettings, updatePcSettings } from '../../src/main/settings'

const now = () => '2026-12-12T12:05:00.000Z'
const dirs: string[] = []

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ce-serials-'))
  dirs.push(dir)
  return join(dir, 'test.sqlite')
}

function memoryDb(): Database.Database {
  const db = new Database(':memory:')
  configure(db)
  runMigrations(db, bundledMigrations, now)
  return db
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('migrations', () => {
  it('applies every bundled migration to an empty database, then nothing on a second run', () => {
    const db = new Database(':memory:')
    const applied = runMigrations(db, bundledMigrations, now)
    expect(applied).toEqual(bundledMigrations.map((m) => m.version))
    expect(runMigrations(db, bundledMigrations, now)).toEqual([])
    expect(currentSchemaVersion(db)).toBe(bundledMigrations.length)
  })

  it('creates every table in the data model', () => {
    const db = memoryDb()
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map((r) => r.name)
      .sort()
    expect(tables).toEqual(
      [
        'audit_log',
        'counted_units',
        'customers',
        'document_exports',
        'order_lines',
        'orders',
        'pricelist_imports',
        'product_aliases',
        'products',
        'schema_migrations',
        'serial_batches',
        'serial_numbers',
        'settings'
      ].sort()
    )
  })

  it('upgrades a version 1 database that already holds data', () => {
    const db = new Database(':memory:')
    configure(db)
    runMigrations(db, bundledMigrations.slice(0, 1), now)
    ensurePcIdentity(db, 'STORES-01')
    updatePcSettings(db, { userName: 'Stores', pcName: 'Stores PC', pcCode: 'ST1' })
    expect(runMigrations(db, bundledMigrations, now)).toEqual(bundledMigrations.slice(1).map((m) => m.version))
    expect(getPcSettings(db)).toMatchObject({ userName: 'Stores', pcCode: 'ST1' })
    expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'view'").get()).toEqual({ n: 2 })
  })

  it('rolls back every pending migration if one fails', () => {
    const db = new Database(':memory:')
    const broken = parseMigrationFiles({
      './0001_ok.sql': 'CREATE TABLE a (x INTEGER);',
      './0002_bad.sql': 'CREATE TABLE b (x INTEGER); THIS IS NOT SQL;'
    })
    expect(() => runMigrations(db, broken, now)).toThrow()
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    expect(names.map((n) => n.name)).toEqual(['schema_migrations'])
  })

  it('refuses a database written by a newer version of the app', () => {
    const db = new Database(':memory:')
    runMigrations(db, bundledMigrations, now)
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(999, 'future', now())
    expect(() => runMigrations(db, bundledMigrations, now)).toThrow(/Install the newer version/)
  })

  it('rejects gaps and badly named migration files', () => {
    expect(() => parseMigrationFiles({ './0001_a.sql': '', './0003_c.sql': '' })).toThrow(/without gaps/)
    expect(() => parseMigrationFiles({ './first.sql': '' })).toThrow(/0001_name\.sql/)
  })
})

describe('connection', () => {
  it('opens a file database in WAL mode with foreign keys on, and passes the integrity check', () => {
    const opened = openDatabase(tempDbPath())
    expect(opened.check).toEqual({ ok: true, detail: 'ok' })
    expect(opened.db.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(opened.db.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(opened.db.pragma('synchronous', { simple: true })).toBe(2)
    expect(opened.schemaVersion).toBe(bundledMigrations.length)
    opened.db.close()
  })
})

describe('schema constraints', () => {
  function seedOrderWithLine(db: Database.Database) {
    db.prepare(
      `INSERT INTO products (id, pc_id, reference, description, requires_serial, source, created_at, updated_at)
       VALUES ('p1', 'pc', 'SCC110020160R', 'SmartSolar MPPT 100/20', 1, 'pricelist', ?, ?)`
    ).run(now(), now())
    db.prepare(
      `INSERT INTO orders (id, pc_id, ps_order_id, source, created_at, updated_at)
       VALUES ('o1', 'pc', '1001', 'manual', ?, ?)`
    ).run(now(), now())
    db.prepare(
      `INSERT INTO order_lines (id, pc_id, order_id, product_id, description_as_ordered, qty_ordered, position, created_at, updated_at)
       VALUES ('l1', 'pc', 'o1', 'p1', 'SmartSolar MPPT 100/20', 2, 1, ?, ?)`
    ).run(now(), now())
    db.prepare(
      `INSERT INTO serial_batches (id, pc_id, order_id, batch_number, serialised_at, captured_by)
       VALUES ('b1', 'pc', 'o1', 1, ?, 'Stores')`
    ).run(now())
  }

  const insertSerial = (db: Database.Database, id: string, serial: string, voided = false) =>
    db
      .prepare(
        `INSERT INTO serial_numbers (id, pc_id, batch_id, order_line_id, serial, scanned_at, entry_method, voided_at, void_reason)
         VALUES (?, 'pc', 'b1', 'l1', ?, ?, 'scan', ?, ?)`
      )
      .run(id, serial, now(), voided ? now() : null, voided ? 'Wrong unit' : null)

  it('allows a serial once while live, and again after the first record is voided', () => {
    const db = memoryDb()
    seedOrderWithLine(db)
    insertSerial(db, 's1', 'HQ2449AB7KM', true)
    insertSerial(db, 's2', 'HQ2449AB7KM')
    expect(() => insertSerial(db, 's3', 'HQ2449AB7KM')).toThrow(/UNIQUE/)
  })

  it('stores serials trimmed and upper case only', () => {
    const db = memoryDb()
    seedOrderWithLine(db)
    expect(() => insertSerial(db, 's1', 'hq2449ab7km')).toThrow(/CHECK/)
    expect(() => insertSerial(db, 's2', ' HQ2449AB7KM')).toThrow(/CHECK/)
  })

  it('needs a reason to void a serial', () => {
    const db = memoryDb()
    seedOrderWithLine(db)
    expect(() =>
      db
        .prepare(
          `INSERT INTO serial_numbers (id, pc_id, batch_id, order_line_id, serial, scanned_at, entry_method, voided_at)
           VALUES ('s1', 'pc', 'b1', 'l1', 'HQ2449AB7KM', ?, 'scan', ?)`
        )
        .run(now(), now())
    ).toThrow(/CHECK/)
  })

  it('blocks deleting an order that has batches', () => {
    const db = memoryDb()
    seedOrderWithLine(db)
    expect(() => db.prepare("DELETE FROM orders WHERE id = 'o1'").run()).toThrow(/FOREIGN KEY/)
  })

  it('keeps PrestaShop order ids unique but allows many orders without one', () => {
    const db = memoryDb()
    const insert = db.prepare(
      `INSERT INTO orders (id, pc_id, ps_order_id, source, created_at, updated_at) VALUES (?, 'pc', ?, 'manual', ?, ?)`
    )
    insert.run('o1', '7561', now(), now())
    insert.run('o2', null, now(), now())
    insert.run('o3', null, now(), now())
    expect(() => insert.run('o4', '7561', now(), now())).toThrow(/UNIQUE/)
  })

  it('rejects an order line with no quantity', () => {
    const db = memoryDb()
    seedOrderWithLine(db)
    expect(() =>
      db
        .prepare(
          `INSERT INTO order_lines (id, pc_id, order_id, product_id, description_as_ordered, qty_ordered, position, created_at, updated_at)
           VALUES ('l2', 'pc', 'o1', 'p1', 'x', 0, 2, ?, ?)`
        )
        .run(now(), now())
    ).toThrow(/CHECK/)
  })
})

describe('PC settings', () => {
  it('creates a PC id once and keeps it', () => {
    const db = memoryDb()
    ensurePcIdentity(db, 'STORES-01')
    const first = getPcSettings(db)
    ensurePcIdentity(db, 'OTHER-NAME')
    expect(getPcSettings(db)).toEqual(first)
    expect(first.pcName).toBe('STORES-01')
    expect(first.userName).toBe('')
    expect(first.pcCode).toMatch(/^[0-9A-F]{4}$/)
    expect(first.pcCode).toBe(first.pcId.slice(-4).toUpperCase())
    expect(first.pcId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('saves the user name and PC name', () => {
    const db = memoryDb()
    ensurePcIdentity(db, 'STORES-01')
    const saved = updatePcSettings(db, { userName: 'Stores', pcName: 'Dispatch PC', pcCode: 'dp1' })
    expect(saved.userName).toBe('Stores')
    expect(saved.pcName).toBe('Dispatch PC')
    expect(saved.pcCode).toBe('DP1')
  })
})
