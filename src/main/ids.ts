import { randomBytes } from 'node:crypto'

let lastMs = 0
let counter = 0

/**
 * RFC 9562 UUID version 7: 48-bit Unix milliseconds, then a 12-bit counter, then random bits.
 * The counter keeps ids created in the same millisecond in creation order, so records from
 * several PCs can later be merged and still sort by time.
 */
export function uuidv7(now: number = Date.now()): string {
  const bytes = randomBytes(16)
  let ms = now
  if (ms <= lastMs) {
    ms = lastMs
    counter = (counter + 1) & 0xfff
    if (counter === 0) ms = lastMs + 1
  } else {
    counter = bytes.readUInt16BE(6) & 0x7ff
  }
  lastMs = ms

  bytes.writeUIntBE(ms, 0, 6)
  bytes[6] = 0x70 | (counter >> 8)
  bytes[7] = counter & 0xff
  bytes[8] = (bytes[8]! & 0x3f) | 0x80

  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
