import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  backupFileName,
  listBackups,
  parseBackupName,
  pruneBackups,
  readContents,
  stageBackup,
  writeBackup
} from '../../../src/main/backup/files'
import { BackupService } from '../../../src/main/backup/service'
import { openDatabase, type OpenedDatabase } from '../../../src/main/db/connection'
import { createContext } from '../../../src/main/data/context'
import { createOrder } from '../../../src/main/data/orders'
import { listOrders } from '../../../src/main/data/queries'
import { ensurePcIdentity, getPcSettings, restorePcIdentity, updatePcSettings } from '../../../src/main/settings'
import { sampleOrder } from '../data/helpers'

const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ce-backup-'))
  dirs.push(dir)
  return dir
}
const opened: OpenedDatabase[] = []

afterEach(() => {
  for (const o of opened.splice(0)) if (o.db.open) o.db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A database file with this PC's identity, user Stores and code ST1. */
function pcDatabase(dir: string, file = 'data.sqlite', pcName = 'Stores PC') {
  const path = join(dir, file)
  const o = openDatabase(path)
  opened.push(o)
  ensurePcIdentity(o.db, pcName)
  const pc = getPcSettings(o.db)
  updatePcSettings(o.db, { pcName, userName: 'Stores', pcCode: file === 'data.sqlite' ? 'ST1' : 'ST2' })
  return { path, opened: o, pcId: pc.pcId }
}

const addOrder = (o: OpenedDatabase, id: string) => {
  const pc = getPcSettings(o.db)
  createOrder(createContext(o.db, pc.pcId, 'Stores'), sampleOrder(id))
}
const orderIds = (o: OpenedDatabase) => {
  const pc = getPcSettings(o.db)
  return listOrders(createContext(o.db, pc.pcId, 'Stores')).rows.map((r) => r.psOrderId)
}

function service(dir: string, db: ReturnType<typeof pcDatabase>, clock: { now: string }) {
  const identity = () => {
    try {
      return getPcSettings(db.opened.db)
    } catch {
      return null
    }
  }
  return new BackupService({
    userData: dir,
    databasePath: db.path,
    opened: db.opened,
    pcCode: () => getPcSettings(db.opened.db).pcCode,
    pcId: () => identity()?.pcId ?? null,
    identity,
    afterRestore: (pc) => {
      if (pc) restorePcIdentity(db.opened.db, pc)
    },
    latestSchema: 99,
    now: () => clock.now
  })
}

describe('backup files', () => {
  it('names backups by PC code and South African date and time, and reads the names back', () => {
    const name = backupFileName('ST1', '2026-12-14T22:30:05.000Z', 'auto')
    // 22:30 UTC is 00:30 the next day in South Africa.
    expect(name).toBe('ce-serials_ST1_2026-12-15_003005_auto.sqlite')
    expect(parseBackupName(name)).toEqual({
      fileName: name,
      pcCode: 'ST1',
      kind: 'auto',
      takenAt: '2026-12-14T22:30:05.000Z'
    })
    expect(parseBackupName('ce-serials_ST1_2026-12-15_003005_2_manual.sqlite')?.kind).toBe('manual')
    expect(parseBackupName('holiday-photos.sqlite')).toBeNull()
    expect(parseBackupName('ce-serials_ST1_2026-12-15_003005_auto.sqlite.part')).toBeNull()
  })

  it('writes a checked, single-file copy that holds the data', async () => {
    const dir = tempDir()
    const db = pcDatabase(dir)
    addOrder(db.opened, '7001')
    const folder = join(dir, 'Backups')
    const path = await writeBackup(db.opened.db, folder, backupFileName('ST1', '2026-12-15T07:00:00Z', 'manual'))
    expect(readdirSync(folder)).toEqual(['ce-serials_ST1_2026-12-15_090000_manual.sqlite'])
    expect(readContents(path)).toMatchObject({ orders: 1, pcCode: 'ST1', pcName: 'Stores PC' })
    // A second backup in the same second does not overwrite the first.
    await writeBackup(db.opened.db, folder, backupFileName('ST1', '2026-12-15T07:00:00Z', 'manual'))
    expect(readdirSync(folder).sort()).toEqual([
      'ce-serials_ST1_2026-12-15_090000_2_manual.sqlite',
      'ce-serials_ST1_2026-12-15_090000_manual.sqlite'
    ])
  })

  it('keeps 30 days, always keeps the newest of each PC, and leaves other files alone', () => {
    const folder = tempDir()
    const make = (name: string) => writeFileSync(join(folder, name), 'x')
    make('ce-serials_ST1_2026-10-01_090000_auto.sqlite')
    make('ce-serials_ST1_2026-11-10_090000_auto.sqlite')
    make('ce-serials_ST1_2026-12-14_090000_manual.sqlite')
    make('ce-serials_ST2_2026-09-01_090000_auto.sqlite')
    make('notes.txt')
    const removed = pruneBackups(folder, '2026-12-15T07:00:00Z')
    expect(removed.sort()).toEqual([
      'ce-serials_ST1_2026-10-01_090000_auto.sqlite',
      'ce-serials_ST1_2026-11-10_090000_auto.sqlite'
    ])
    expect(listBackups(folder).map((b) => b.fileName)).toEqual([
      'ce-serials_ST1_2026-12-14_090000_manual.sqlite',
      'ce-serials_ST2_2026-09-01_090000_auto.sqlite'
    ])
    expect(existsSync(join(folder, 'notes.txt'))).toBe(true)
  })

  it('refuses a file that is not a backup, and one from a newer version of the app', async () => {
    const dir = tempDir()
    const fake = join(dir, 'fake.sqlite')
    writeFileSync(fake, 'This is not a database, just text in a file with the right name.'.repeat(20))
    expect(() => stageBackup(fake, join(dir, 'work'), 'a', 99)).toThrow(
      'fake.sqlite is not a Create Energy Serials backup.'
    )

    const db = pcDatabase(dir)
    const path = await writeBackup(db.opened.db, join(dir, 'b'), 'ce-serials_ST1_2026-12-15_090000_manual.sqlite')
    expect(() => stageBackup(path, join(dir, 'work'), 'b', 1)).toThrow(/made by a newer version of the app/)
    expect(readdirSync(join(dir, 'work'))).toEqual([])
  })
})

describe('backup service', () => {
  it('backs up once on the first open of each South African day', async () => {
    const dir = tempDir()
    const db = pcDatabase(dir)
    const clock = { now: '2026-12-15T05:00:00.000Z' }
    const backups = service(dir, db, clock)
    expect(await backups.dailyIfDue()).toBe(true)
    clock.now = '2026-12-15T20:00:00.000Z'
    expect(await backups.dailyIfDue()).toBe(false)
    // 22:30 UTC is already the 16th in South Africa.
    clock.now = '2026-12-15T22:30:00.000Z'
    expect(await backups.dailyIfDue()).toBe(true)
    const status = backups.status()
    expect(status.usingDefault).toBe(true)
    expect(status.folder).toBe(join(dir, 'Backups'))
    expect(status.backups.map((b) => b.kind)).toEqual(['auto', 'auto'])
    expect(status.lastAt).toBe('2026-12-15T22:30:00.000Z')
  })

  it('records a failed backup and shows it until a backup works', async () => {
    const dir = tempDir()
    const db = pcDatabase(dir)
    const backups = service(dir, db, { now: '2026-12-15T05:00:00.000Z' })
    backups.setFolder(join(dir, 'unplugged-drive'))
    await expect(backups.backupNow()).rejects.toThrow(/backup folder cannot be reached/)
    expect(backups.status()).toMatchObject({
      folderMissing: true,
      lastError: expect.stringMatching(/cannot be reached/)
    })
    backups.setFolder(join(dir, 'Backups'))
    await backups.backupNow()
    expect(backups.status()).toMatchObject({ usingDefault: true, lastError: null })
  })

  it('does not back up a database that failed its check', async () => {
    const dir = tempDir()
    const db = pcDatabase(dir)
    db.opened.check = { ok: false, detail: 'page 4 is never used' }
    const backups = service(dir, db, { now: '2026-12-15T05:00:00.000Z' })
    await expect(backups.backupNow()).rejects.toThrow(/failed its check, so it is not backed up/)
    expect(await backups.dailyIfDue()).toBe(false)
  })

  it('restores a backup after a safety copy, and the data is usable at once', async () => {
    const dir = tempDir()
    const db = pcDatabase(dir)
    const clock = { now: '2026-12-15T05:00:00.000Z' }
    const backups = service(dir, db, clock)
    addOrder(db.opened, '7001')
    const before = await backups.backupNow()
    addOrder(db.opened, '7002')
    const oldHandle = db.opened.db

    const candidate = backups.inspectListed(before.backups[0]!.fileName)
    expect(candidate).toMatchObject({ samePc: true, orders: 1, pcCode: 'ST1' })
    clock.now = '2026-12-15T06:00:00.000Z'
    const { safetyCopy } = await backups.restore(candidate.token)

    expect(db.opened.db).not.toBe(oldHandle)
    expect(db.opened.check.ok).toBe(true)
    expect(orderIds(db.opened)).toEqual(['7001'])
    addOrder(db.opened, '7003')
    expect(orderIds(db.opened).sort()).toEqual(['7001', '7003'])
    // The safety copy holds the data from just before the restore.
    expect(safetyCopy).toMatch(/ce-serials_ST1_2026-12-15_080000_safety\.sqlite$/)
    expect(readContents(safetyCopy).orders).toBe(2)
    expect(readdirSync(join(dir, 'restore-staging'))).toEqual([])
  })

  it('keeps this PC its own identity when restoring another PC backup', async () => {
    const dir = tempDir()
    const mine = pcDatabase(dir, 'data.sqlite', 'Stores PC')
    const other = pcDatabase(dir, 'other.sqlite', 'Workshop PC')
    addOrder(other.opened, '8001')
    const otherCopy = await writeBackup(
      other.opened.db,
      join(dir, 'usb'),
      backupFileName('ST2', '2026-12-14T07:00:00Z', 'manual')
    )

    const backups = service(dir, mine, { now: '2026-12-15T05:00:00.000Z' })
    const candidate = backups.inspect(otherCopy)
    expect(candidate).toMatchObject({ samePc: false, pcName: 'Workshop PC', pcCode: 'ST2', orders: 1 })
    await backups.restore(candidate.token)
    expect(orderIds(mine.opened)).toEqual(['8001'])
    expect(getPcSettings(mine.opened.db)).toMatchObject({ pcId: mine.pcId, pcName: 'Stores PC', pcCode: 'ST1' })
  })

  it('restores over a database too damaged to read, keeping the damaged file as a raw safety copy', async () => {
    const dir = tempDir()
    const good = pcDatabase(dir, 'other.sqlite', 'Stores PC')
    addOrder(good.opened, '7001')
    const backup = await writeBackup(
      good.opened.db,
      join(dir, 'usb'),
      backupFileName('ST2', '2026-12-14T07:00:00Z', 'manual')
    )

    const path = join(dir, 'data.sqlite')
    writeFileSync(path, 'Overwritten by something else. '.repeat(200))
    const damaged = openDatabase(path)
    opened.push(damaged)
    expect(damaged.check.ok).toBe(false)
    expect(damaged.schemaVersion).toBe(0)

    const db = { path, opened: damaged, pcId: '' }
    const backups = service(dir, db, { now: '2026-12-15T05:00:00.000Z' })
    const candidate = backups.inspect(backup)
    expect(candidate.samePc).toBe(false)
    const { safetyCopy } = await backups.restore(candidate.token)
    expect(damaged.check.ok).toBe(true)
    expect(orderIds(damaged)).toEqual(['7001'])
    // The damaged file is kept byte for byte, named as a safety copy.
    expect(safetyCopy).toMatch(/ce-serials_XX_2026-12-15_070000_safety\.sqlite$/)
    expect(readFileSync(safetyCopy, 'utf8')).toContain('Overwritten by something else.')
  })

  it('lets a restore be called off, and refuses an expired or unknown one', async () => {
    const dir = tempDir()
    const db = pcDatabase(dir)
    const backups = service(dir, db, { now: '2026-12-15T05:00:00.000Z' })
    const status = await backups.backupNow()
    const candidate = backups.inspectListed(status.backups[0]!.fileName)
    backups.cancel(candidate.token)
    await expect(backups.restore(candidate.token)).rejects.toThrow('This restore has expired. Choose the backup again.')
    expect(() => backups.inspectListed('..\\data.sqlite')).toThrow('That is not a backup file name.')
  })

  it('ignores an unreadable settings file and starts from the defaults', () => {
    const dir = tempDir()
    const db = pcDatabase(dir)
    writeFileSync(join(dir, 'backup-settings.json'), '{ not json')
    utimesSync(join(dir, 'backup-settings.json'), new Date(), new Date())
    expect(service(dir, db, { now: '2026-12-15T05:00:00.000Z' }).status()).toMatchObject({
      usingDefault: true,
      lastAt: null
    })
  })
})
