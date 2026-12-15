// Backups of this PC's database. Each backup is a single, checked SQLite file.

export type BackupKind = 'auto' | 'manual' | 'safety'

export const BACKUP_KEEP_DAYS = 30

export interface BackupFile {
  fileName: string
  kind: BackupKind
  /** The PC code of the PC that made the backup. */
  pcCode: string
  /** When it was taken, UTC ISO, read from the file name. */
  takenAt: string
  bytes: number
}

export interface BackupStatus {
  folder: string
  /** True while the folder is the one inside the app's own data folder. */
  usingDefault: boolean
  /** The folder cannot be reached (an unplugged drive, OneDrive not signed in). */
  folderMissing: boolean
  lastAt: string | null
  lastFile: string | null
  /** The last attempt failed, after the last good backup. */
  lastError: string | null
  lastErrorAt: string | null
  /** Newest first, every PC's backups in the folder. */
  backups: BackupFile[]
}

/** A backup checked and ready to restore. Nothing has been changed yet. */
export interface RestoreCandidate {
  token: string
  fileName: string
  takenAt: string | null
  pcId: string | null
  pcName: string | null
  pcCode: string | null
  /** The backup came from this PC. */
  samePc: boolean
  schemaVersion: number
  orders: number
  serials: number
  /** The newest scan or count in the backup. */
  lastActivityAt: string | null
}
