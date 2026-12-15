export const DISPLAY_TIME_ZONE = 'Africa/Johannesburg'

const displayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: DISPLAY_TIME_ZONE,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})

/** Formats a stored UTC ISO timestamp as "12 Dec 2026, 14:05" in South African time. */
export function formatDisplayTime(isoUtc: string): string {
  const date = new Date(isoUtc)
  if (Number.isNaN(date.getTime())) throw new RangeError(`Not a valid timestamp: ${isoUtc}`)
  const parts = Object.fromEntries(displayFormat.formatToParts(date).map((p) => [p.type, p.value]))
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}`
}

export function nowUtcIso(): string {
  return new Date().toISOString()
}

const dateParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: DISPLAY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

/** "12 Dec 2026" in South African time. */
export function formatDisplayDate(isoUtc: string): string {
  return formatDisplayTime(isoUtc).split(',')[0] ?? ''
}

/** The South African calendar date of a timestamp as YYYY-MM-DD, for a date input. */
export function toDateInput(isoUtc: string): string {
  return dateParts.format(new Date(isoUtc))
}

/** A YYYY-MM-DD date from a date input as midnight South African time. */
export function fromDateInput(date: string): string {
  return `${date}T00:00:00+02:00`
}
