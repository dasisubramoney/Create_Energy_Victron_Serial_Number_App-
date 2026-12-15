import type { CustomerRecord } from '@shared/domain'
import { customerInputSchema, type CustomerInput } from '@shared/schemas/orders'
import { audit, DomainError, tx, type DataContext } from './context'

interface CustomerRow {
  id: string
  company: string
  contact_person: string | null
  email: string | null
  phone: string | null
  vat_number: string | null
  address: string | null
  notes: string | null
  anonymised_at: string | null
}

const toRecord = (r: CustomerRow): CustomerRecord => ({
  id: r.id,
  company: r.company,
  contactPerson: r.contact_person,
  email: r.email,
  phone: r.phone,
  vatNumber: r.vat_number,
  address: r.address,
  notes: r.notes,
  anonymisedAt: r.anonymised_at
})

export function getCustomer(ctx: DataContext, id: string): CustomerRecord | null {
  const row = ctx.db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as CustomerRow | undefined
  return row ? toRecord(row) : null
}

/** Reuses a customer with the same VAT number, or failing that the same company name. */
export function findCustomer(ctx: DataContext, company: string, vatNumber: string | null): CustomerRecord | null {
  if (vatNumber) {
    const byVat = ctx.db
      .prepare('SELECT * FROM customers WHERE vat_number = ? AND anonymised_at IS NULL ORDER BY created_at LIMIT 1')
      .get(vatNumber) as CustomerRow | undefined
    if (byVat) return toRecord(byVat)
  }
  const byName = ctx.db
    .prepare(
      'SELECT * FROM customers WHERE company = ? COLLATE NOCASE AND anonymised_at IS NULL ORDER BY created_at LIMIT 1'
    )
    .get(company.trim()) as CustomerRow | undefined
  return byName ? toRecord(byName) : null
}

export function createCustomer(ctx: DataContext, input: CustomerInput): CustomerRecord {
  const data = customerInputSchema.parse(input)
  const id = ctx.newId()
  const at = ctx.now()
  tx(ctx, () => {
    ctx.db
      .prepare(
        `INSERT INTO customers (id, pc_id, company, contact_person, vat_number, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, ctx.pcId, data.company, data.contactPerson, data.vatNumber, data.notes, at, at)
    audit(ctx, 'customer', id, 'create', null, data)
  })
  return getCustomer(ctx, id)!
}

export function findOrCreateCustomer(ctx: DataContext, input: CustomerInput): CustomerRecord {
  const data = customerInputSchema.parse(input)
  return findCustomer(ctx, data.company, data.vatNumber) ?? createCustomer(ctx, input)
}

export function updateCustomer(ctx: DataContext, id: string, input: CustomerInput): CustomerRecord {
  const before = getCustomer(ctx, id)
  if (!before) throw new DomainError('not-found', 'That customer no longer exists.')
  if (before.anonymisedAt) throw new DomainError('anonymised', 'This customer was anonymised and cannot be edited.')
  const data = customerInputSchema.parse(input)
  tx(ctx, () => {
    ctx.db
      .prepare(
        `UPDATE customers SET company = ?, contact_person = ?, vat_number = ?, notes = ?, updated_at = ? WHERE id = ?`
      )
      .run(data.company, data.contactPerson, data.vatNumber, data.notes, ctx.now(), id)
    audit(ctx, 'customer', id, 'update', before, data)
  })
  return getCustomer(ctx, id)!
}

/** What this PC holds about a customer, for a POPIA access request. */
export function exportCustomerPersonalData(ctx: DataContext, id: string) {
  const customer = getCustomer(ctx, id)
  if (!customer) throw new DomainError('not-found', 'That customer no longer exists.')
  const orders = ctx.db
    .prepare(
      `SELECT ps_order_id AS orderId, ps_reference AS reference, invoice_no AS invoice, order_date AS orderDate
       FROM orders WHERE customer_id = ? ORDER BY order_date, created_at`
    )
    .all(id)
  return { customer, orders, exportedAt: ctx.now() }
}

/**
 * Removes the customer's identifying details (POPIA protects companies as well as people).
 * Orders and serials stay, linked to the anonymised record. The audit entry keeps no personal data.
 */
export function anonymiseCustomer(ctx: DataContext, id: string): CustomerRecord {
  const before = getCustomer(ctx, id)
  if (!before) throw new DomainError('not-found', 'That customer no longer exists.')
  if (before.anonymisedAt) return before
  tx(ctx, () => {
    const at = ctx.now()
    ctx.db
      .prepare(
        `UPDATE customers SET company = ?, contact_person = NULL, email = NULL, phone = NULL, vat_number = NULL,
           address = NULL, notes = NULL, anonymised_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(`Anonymised customer ${id.slice(-6).toUpperCase()}`, at, at, id)
    audit(ctx, 'customer', id, 'anonymise')
  })
  return getCustomer(ctx, id)!
}
