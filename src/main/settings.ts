import type Database from 'better-sqlite3'
import type { PcSettings } from '@shared/ipc'
import { pcSettingsUpdateSchema, type PcSettingsUpdate } from '@shared/schemas/settings'
import { scannerSettingsSchema, type ScannerSettings } from '@shared/schemas/screens'
import { nowUtcIso } from '@shared/time'
import type { CompanySettings } from '@shared/documents'
import { companySettingsSchema, type CompanySettingsInput } from '@shared/schemas/documents'
import { uuidv7 } from './ids'

const KEYS = { pcId: 'pc_id', pcName: 'pc_name', userName: 'user_name', pcCode: 'pc_code' } as const

function read(db: Database.Database, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return row ? (JSON.parse(row.value) as string) : undefined
}

function write(db: Database.Database, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value), nowUtcIso())
}

/** The default PC code comes from the random end of the PC id, so two PCs never start equal. */
export function defaultPcCode(pcId: string): string {
  return pcId.replace(/-/g, '').slice(-4).toUpperCase()
}

/** Creates the PC id on first run (it never changes after that) and fills missing defaults. */
export function ensurePcIdentity(db: Database.Database, defaultPcName: string): void {
  db.transaction(() => {
    if (!read(db, KEYS.pcId)) write(db, KEYS.pcId, uuidv7())
    const pcId = read(db, KEYS.pcId)!
    if (read(db, KEYS.pcName) === undefined) write(db, KEYS.pcName, defaultPcName)
    if (read(db, KEYS.userName) === undefined) write(db, KEYS.userName, '')
    if (read(db, KEYS.pcCode) === undefined) write(db, KEYS.pcCode, defaultPcCode(pcId))
  })()
}

export function getPcSettings(db: Database.Database): PcSettings {
  const pcId = read(db, KEYS.pcId)
  if (!pcId) throw new Error('This PC has no id yet. Restart the app.')
  return {
    pcId,
    pcName: read(db, KEYS.pcName) ?? '',
    userName: read(db, KEYS.userName) ?? '',
    pcCode: read(db, KEYS.pcCode) ?? defaultPcCode(pcId)
  }
}

export function updatePcSettings(db: Database.Database, update: PcSettingsUpdate): PcSettings {
  const data = pcSettingsUpdateSchema.parse(update)
  const before = getPcSettings(db)
  db.transaction(() => {
    write(db, KEYS.pcName, data.pcName)
    write(db, KEYS.userName, data.userName)
    write(db, KEYS.pcCode, data.pcCode)
    db.prepare(
      `INSERT INTO audit_log (id, pc_id, entity, entity_id, action, before_json, after_json, user, at)
       VALUES (?, ?, 'settings', 'pc', 'update', ?, ?, ?, ?)`
    ).run(
      uuidv7(),
      before.pcId,
      JSON.stringify({ pcName: before.pcName, userName: before.userName, pcCode: before.pcCode }),
      JSON.stringify(data),
      data.userName,
      nowUtcIso()
    )
  })()
  return getPcSettings(db)
}

/**
 * After a restore: this PC keeps its own id, name, code and user, whatever the backup held. A
 * backup from another PC would otherwise give two PCs the same id and certificate numbers.
 */
export function restorePcIdentity(db: Database.Database, pc: PcSettings): void {
  db.transaction(() => {
    const restored = read(db, KEYS.pcId) ?? null
    write(db, KEYS.pcId, pc.pcId)
    write(db, KEYS.pcName, pc.pcName)
    write(db, KEYS.userName, pc.userName)
    write(db, KEYS.pcCode, pc.pcCode)
    db.prepare(
      `INSERT INTO audit_log (id, pc_id, entity, entity_id, action, before_json, after_json, user, at)
       VALUES (?, ?, 'settings', 'pc', 'restore', ?, ?, ?, ?)`
    ).run(uuidv7(), pc.pcId, JSON.stringify({ pcId: restored }), JSON.stringify(pc), pc.userName, nowUtcIso())
  })()
}

const SCANNER_KEYS = { stripPrefix: 'scan_strip_prefix', stripSuffix: 'scan_strip_suffix' } as const

/** Characters the barcode scanner adds around each code. Both empty unless set in Settings. */
export function getScannerSettings(db: Database.Database): ScannerSettings {
  return {
    stripPrefix: read(db, SCANNER_KEYS.stripPrefix) ?? '',
    stripSuffix: read(db, SCANNER_KEYS.stripSuffix) ?? ''
  }
}

export function updateScannerSettings(db: Database.Database, update: ScannerSettings): ScannerSettings {
  const data = scannerSettingsSchema.parse(update)
  const before = getScannerSettings(db)
  const pc = getPcSettings(db)
  db.transaction(() => {
    write(db, SCANNER_KEYS.stripPrefix, data.stripPrefix)
    write(db, SCANNER_KEYS.stripSuffix, data.stripSuffix)
    db.prepare(
      `INSERT INTO audit_log (id, pc_id, entity, entity_id, action, before_json, after_json, user, at)
       VALUES (?, ?, 'settings', 'scanner', 'update', ?, ?, ?, ?)`
    ).run(uuidv7(), pc.pcId, JSON.stringify(before), JSON.stringify(data), pc.userName || 'unknown', nowUtcIso())
  })()
  return getScannerSettings(db)
}

const COMPANY_KEY = 'company'

/** Only the name and website are known from the brief. The rest waits for the client. */
const COMPANY_DEFAULTS: CompanySettings = {
  name: 'Create Energy',
  registrationNo: '',
  vatNumber: '',
  address: '',
  phone: '',
  email: '',
  website: 'createenergy.co.za',
  printContactName: false,
  exportFolder: ''
}

export function getCompanySettings(db: Database.Database): CompanySettings {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(COMPANY_KEY) as { value: string } | undefined
  if (!row) return { ...COMPANY_DEFAULTS }
  const stored = JSON.parse(row.value) as Partial<CompanySettings>
  return { ...COMPANY_DEFAULTS, ...stored }
}

export function updateCompanySettings(db: Database.Database, update: CompanySettingsInput): CompanySettings {
  const data = companySettingsSchema.parse(update)
  const before = getCompanySettings(db)
  const pc = getPcSettings(db)
  db.transaction(() => {
    db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(COMPANY_KEY, JSON.stringify(data), nowUtcIso())
    db.prepare(
      `INSERT INTO audit_log (id, pc_id, entity, entity_id, action, before_json, after_json, user, at)
       VALUES (?, ?, 'settings', 'company', 'update', ?, ?, ?, ?)`
    ).run(uuidv7(), pc.pcId, JSON.stringify(before), JSON.stringify(data), pc.userName || 'unknown', nowUtcIso())
  })()
  return getCompanySettings(db)
}
