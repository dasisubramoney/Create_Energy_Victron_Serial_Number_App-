import { z } from 'zod'
import { id } from './orders'

export const exportRequestSchema = z
  .object({
    orderId: id,
    batchId: id
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    format: z.enum(['pdf', 'docx', 'csv', 'xlsx'])
  })
  .strict()
export type ExportRequest = z.input<typeof exportRequestSchema>

export const exportIdSchema = z.object({ exportId: id }).strict()

const text = (max: number) => z.string().trim().max(max)

export const companySettingsSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter the company name.').max(120),
    registrationNo: text(40),
    vatNumber: text(40),
    address: text(300),
    phone: text(40),
    email: z.union([
      z.literal(''),
      z.string().trim().email('Enter a valid email address, or leave it empty.').max(120)
    ]),
    website: text(120),
    printContactName: z.boolean(),
    exportFolder: text(500)
  })
  .strict()
export type CompanySettingsInput = z.input<typeof companySettingsSchema>

export const voidSerialSchema = z
  .object({
    serialId: id,
    reason: z.string().trim().min(3, 'Give a reason for voiding this serial.').max(500)
  })
  .strict()

export const productListSchema = z.object({ query: z.string().max(100), includeInactive: z.boolean() }).strict()

export const productSerialSchema = z.object({ productId: id, requiresSerial: z.boolean() }).strict()
