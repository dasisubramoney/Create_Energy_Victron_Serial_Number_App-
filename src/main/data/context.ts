import type Database from 'better-sqlite3'
import { uuidv7 } from '../ids'

/** Everything a repository call needs: the database, who is working, on which PC, and when. */
export interface DataContext {
  db: Database.Database
  pcId: string
  /** The user name from Settings. Empty until set. */
  user: string
  now: () => string
  newId: () => string
}

export function createContext(
  db: Database.Database,
  pcId: string,
  user: string,
  now: () => string = () => new Date().toISOString()
): DataContext {
  return { db, pcId, user, now, newId: () => uuidv7() }
}

/** A rule was broken. The message is shown to the user as is, so it says what to do. */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'DomainError'
  }
}

export function requireUser(ctx: DataContext): string {
  if (!ctx.user.trim()) {
    throw new DomainError('no-user', 'Set your name in Settings first. It is printed as Captured by on every batch.')
  }
  return ctx.user
}

export function audit(
  ctx: DataContext,
  entity: string,
  entityId: string,
  action: string,
  before: unknown = null,
  after: unknown = null
): void {
  ctx.db
    .prepare(
      `INSERT INTO audit_log (id, pc_id, entity, entity_id, action, before_json, after_json, user, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      ctx.newId(),
      ctx.pcId,
      entity,
      entityId,
      action,
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
      ctx.user || 'unknown',
      ctx.now()
    )
}

export interface AuditEntry {
  entity: string
  entityId: string
  action: string
  before: unknown
  after: unknown
  user: string
  at: string
}

export function auditTrail(ctx: DataContext, entity: string, entityId: string): AuditEntry[] {
  const rows = ctx.db
    .prepare(
      `SELECT entity, entity_id, action, before_json, after_json, user, at FROM audit_log
       WHERE entity = ? AND entity_id = ? ORDER BY at, id`
    )
    .all(entity, entityId) as {
    entity: string
    entity_id: string
    action: string
    before_json: string | null
    after_json: string | null
    user: string
    at: string
  }[]
  return rows.map((r) => ({
    entity: r.entity,
    entityId: r.entity_id,
    action: r.action,
    before: r.before_json ? JSON.parse(r.before_json) : null,
    after: r.after_json ? JSON.parse(r.after_json) : null,
    user: r.user,
    at: r.at
  }))
}

/** Runs fn in a transaction. Nested calls join the outer transaction. */
export function tx<T>(ctx: DataContext, fn: () => T): T {
  return ctx.db.transaction(fn)()
}
