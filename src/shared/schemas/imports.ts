import { z } from 'zod'
import { customerInputSchema, orderHeaderInputSchema, orderLineInputSchema } from './orders'

const token = z.string().uuid('This import has expired. Choose the file again.')
const reference = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .transform((v) => v.toUpperCase())

export const pricelistDecisionsSchema = z
  .object({
    token,
    /** Price list products the new list no longer has. Anything not listed stays active. */
    missing: z.record(reference, z.enum(['keep', 'inactive'])),
    /** An order reference not in the list, mapped to a list reference. Null leaves it as it is. */
    mappings: z.record(reference, reference.nullable())
  })
  .strict()
export type PricelistDecisions = z.input<typeof pricelistDecisionsSchema>

export const importTokenSchema = z.object({ token }).strict()

export const orderImportSaveSchema = z
  .object({
    token,
    header: orderHeaderInputSchema,
    /** The customer as reviewed. Null keeps the order without a customer. */
    customer: customerInputSchema.nullable(),
    lines: z.array(orderLineInputSchema).max(200, 'An order can have up to 200 lines.')
  })
  .strict()
export type OrderImportSave = z.input<typeof orderImportSaveSchema>
