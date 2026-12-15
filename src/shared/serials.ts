// Pure helpers for scanned codes, shared by main (rules) and renderer (instant feedback).

export interface ScannerRules {
  /** Characters a scanner adds before the code, e.g. "]C1" for an AIM symbology id. */
  stripPrefix: string
  /** Characters a scanner adds after the code, before Enter. */
  stripSuffix: string
}

export const NO_SCANNER_RULES: ScannerRules = { stripPrefix: '', stripSuffix: '' }

/** Trims, removes configured scanner prefix/suffix and any inner whitespace, upper-cases. */
export function normaliseScan(raw: string, rules: ScannerRules = NO_SCANNER_RULES): string {
  let code = raw.trim()
  if (rules.stripPrefix && code.startsWith(rules.stripPrefix)) code = code.slice(rules.stripPrefix.length)
  if (rules.stripSuffix && code.endsWith(rules.stripSuffix)) code = code.slice(0, -rules.stripSuffix.length)
  return code.replace(/\s+/g, '').toUpperCase()
}

/**
 * Victron serials: "HQ", 4 digits (year and week), 5 letters or digits, e.g. HQ2449AB7KM.
 * A mismatch is a warning only: batteries and third-party items can differ.
 */
export const VICTRON_SERIAL_PATTERN = /^HQ\d{4}[A-Z0-9]{5}$/

export function looksLikeVictronSerial(code: string): boolean {
  return VICTRON_SERIAL_PATTERN.test(code)
}

/** A 13-digit EAN barcode (the product barcode on the box, not the serial). */
export function isEan13(code: string): boolean {
  return /^\d{13}$/.test(code)
}

/** Victron article numbers, as printed in the price list: SCC110020160R, ASS030537010. */
export const VICTRON_REFERENCE_PATTERN = /^[A-Z]{3}[0-9]{6}[0-9A-Z]{2,4}$/

/** References starting with ASS (cables, interfaces, accessories) are quantity only by default. */
export function defaultRequiresSerial(reference: string): boolean {
  return !reference.toUpperCase().startsWith('ASS')
}
