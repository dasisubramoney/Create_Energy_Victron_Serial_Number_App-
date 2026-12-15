import { z } from 'zod'

const nameField = (label: string) =>
  z.string().trim().min(1, `Enter the ${label}.`).max(60, `Keep the ${label} under 60 characters.`)

/** Short code for this PC, part of every certificate number: SC-<PC code>-2026-0001. */
export const PC_CODE_PATTERN = /^[A-Z0-9]{2,6}$/

export const pcSettingsUpdateSchema = z
  .object({
    pcName: nameField('PC name'),
    userName: nameField('name'),
    pcCode: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .pipe(z.string().regex(PC_CODE_PATTERN, 'The PC code is 2 to 6 letters or digits, for example ST1.'))
  })
  .strict()

export type PcSettingsUpdate = z.input<typeof pcSettingsUpdateSchema>

export const noPayloadSchema = z.undefined()

/** A backup in the backup folder, named by file name only. */
export const backupFileSchema = z.object({ fileName: z.string().min(1).max(200) }).strict()

export const backupTokenSchema = z.object({ token: z.uuid() }).strict()
