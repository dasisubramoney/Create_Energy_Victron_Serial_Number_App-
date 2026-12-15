import { z } from 'zod'
import { ORDER_STATUSES } from '../domain'
import { customerInputSchema, id, orderHeaderInputSchema, orderLineInputSchema } from './orders'

export const orderIdSchema = z.object({ orderId: id }).strict()
export const batchIdSchema = z.object({ batchId: id }).strict()

export const orderListInputSchema = z
  .object({
    query: z.string().max(100).optional(),
    status: z
      .enum(ORDER_STATUSES as [string, ...string[]])
      .nullable()
      .optional(),
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).optional()
  })
  .strict()

export const searchInputSchema = z.object({ query: z.string().max(100) }).strict()

/** One line in the order edit form. lineId is set for a line already saved. */
export const orderEditLineSchema = orderLineInputSchema.extend({
  lineId: id
    .nullable()
    .optional()
    .transform((v) => v ?? null)
})

/** The whole order edit form, saved in one transaction. orderId null creates a manual order. */
export const orderSaveSchema = z
  .object({
    orderId: id.nullable(),
    header: orderHeaderInputSchema.omit({ customerId: true }),
    customer: customerInputSchema.nullable(),
    lines: z.array(orderEditLineSchema).max(200, 'An order can have up to 200 lines.')
  })
  .strict()
export type OrderSave = z.input<typeof orderSaveSchema>

export const orderCancelSchema = z
  .object({
    orderId: id,
    reason: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .optional()
      .transform((v) => (v ? v : null))
  })
  .strict()

export const batchStartSchema = z.object({ orderId: id, stockRef: z.string().max(60).nullable().optional() }).strict()

export const stockRefSchema = z.object({ batchId: id, stockRef: z.string().max(60).nullable() }).strict()

export const scannerSettingsSchema = z
  .object({
    stripPrefix: z.string().max(10, 'Keep the prefix under 10 characters.'),
    stripSuffix: z.string().max(10, 'Keep the suffix under 10 characters.')
  })
  .strict()
export type ScannerSettings = z.infer<typeof scannerSettingsSchema>
