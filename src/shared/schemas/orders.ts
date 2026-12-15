import { z } from 'zod'

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null)

const reference = z
  .string()
  .trim()
  .min(1, 'Enter the reference.')
  .max(40)
  .transform((v) => v.toUpperCase())

export const id = z.string().uuid('Not a valid record id.')

export const customerInputSchema = z
  .object({
    company: z.string().trim().min(1, 'Enter the customer company.').max(200),
    contactPerson: optionalText(120),
    vatNumber: optionalText(40),
    notes: optionalText(2000)
  })
  .strict()
export type CustomerInput = z.input<typeof customerInputSchema>

export const orderLineInputSchema = z
  .object({
    reference,
    description: z.string().trim().min(1, 'Enter the product description.').max(300),
    psSupplierReference: optionalText(40),
    qtyOrdered: z
      .number()
      .int('Quantity must be a whole number.')
      .min(1, 'Quantity must be at least 1.')
      .max(10000, 'Quantity over 10,000: check the order.'),
    lineNote: optionalText(500)
  })
  .strict()
export type OrderLineInput = z.input<typeof orderLineInputSchema>

export const orderHeaderInputSchema = z
  .object({
    psOrderId: optionalText(20).refine((v) => v === null || /^\d+$/.test(v), 'The order ID is digits only, e.g. 7561.'),
    psReference: optionalText(20).transform((v) => v?.toUpperCase() ?? null),
    invoiceNo: optionalText(40).transform((v) => v?.replace(/^#/, '') ?? null),
    deliverySlipNo: optionalText(40).transform((v) => v?.replace(/^#/, '') ?? null),
    customerPo: optionalText(60),
    customerId: id
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    orderDate: z
      .string()
      .datetime({ offset: true })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    psPrivateNote: optionalText(5000),
    notes: optionalText(5000)
  })
  .strict()
export type OrderHeaderInput = z.input<typeof orderHeaderInputSchema>

export const newOrderInputSchema = z
  .object({
    header: orderHeaderInputSchema,
    lines: z.array(orderLineInputSchema).max(200, 'An order can have up to 200 lines.'),
    source: z.enum(['pdf-import', 'manual']),
    sourceFileSha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable()
      .optional()
      .transform((v) => v ?? null)
  })
  .strict()
export type NewOrderInput = z.input<typeof newOrderInputSchema>

export const scanInputSchema = z
  .object({
    batchId: id,
    code: z.string().max(200),
    lineId: id
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    method: z.enum(['scan', 'typed'])
  })
  .strict()
export type ScanInput = z.input<typeof scanInputSchema>

export const voidSerialInputSchema = z
  .object({
    serialId: id,
    reason: z.string().trim().min(3, 'Give a reason for voiding this serial.').max(500)
  })
  .strict()
export type VoidSerialInput = z.input<typeof voidSerialInputSchema>

/** "No serial number": a quantity of one line put into a batch without serials. */
export const countInputSchema = z
  .object({
    batchId: id,
    lineId: id,
    qty: z
      .number({ message: 'Enter how many units.' })
      .int('Enter a whole number of units.')
      .min(1, 'Enter at least 1 unit.')
      .max(100000, 'That is more units than any line holds.')
  })
  .strict()
export type CountInput = z.input<typeof countInputSchema>

export const voidCountInputSchema = z
  .object({
    countId: id,
    reason: z.string().trim().min(3, 'Give a reason for voiding this count.').max(500)
  })
  .strict()
export type VoidCountInput = z.input<typeof voidCountInputSchema>

export const productInputSchema = z
  .object({
    reference,
    description: z.string().trim().min(1, 'Enter the product description.').max(300),
    section: optionalText(120),
    requiresSerial: z.boolean().optional()
  })
  .strict()
export type ProductInput = z.input<typeof productInputSchema>
