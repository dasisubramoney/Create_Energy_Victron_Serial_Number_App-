import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { uuidv7 } from '../../src/main/ids'
import { contrastRatio, evaluatePairs, readThemeColours } from '../../src/shared/contrast'
import { pcSettingsUpdateSchema } from '../../src/shared/schemas/settings'
import { formatDisplayTime } from '../../src/shared/time'

describe('uuidv7', () => {
  const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

  it('has the version 7 layout and the creation time in the first 48 bits', () => {
    const at = Date.UTC(2026, 11, 12, 12, 5)
    const id = uuidv7(at)
    expect(id).toMatch(pattern)
    expect(parseInt(id.replace(/-/g, '').slice(0, 12), 16)).toBeGreaterThanOrEqual(at)
  })

  it('sorts in creation order, also within one millisecond', () => {
    const ids = Array.from({ length: 5000 }, () => uuidv7(Date.UTC(2030, 0, 1)))
    expect([...ids].sort()).toEqual(ids)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('formatDisplayTime', () => {
  it('shows UTC timestamps in South African time', () => {
    expect(formatDisplayTime('2026-12-12T12:05:00.000Z')).toBe('12 Dec 2026, 14:05')
    expect(formatDisplayTime('2026-12-31T22:30:00Z')).toBe('1 Jan 2027, 00:30')
  })

  it('rejects text that is not a timestamp', () => {
    expect(() => formatDisplayTime('yesterday')).toThrow(RangeError)
  })
})

describe('colour contrast', () => {
  it('matches known WCAG reference values', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2)
  })

  it('every colour pair the app uses meets its WCAG 2.2 AA minimum', () => {
    const css = readFileSync(new URL('../../src/renderer/src/styles/theme.css', import.meta.url), 'utf8')
    const failures = evaluatePairs(readThemeColours(css)).filter((r) => !r.passes)
    expect(failures).toEqual([])
  })
})

describe('PC settings validation', () => {
  it('trims names and refuses blanks and unknown fields', () => {
    expect(pcSettingsUpdateSchema.parse({ userName: '  Stores ', pcName: 'Dispatch PC', pcCode: ' st1 ' })).toEqual({
      userName: 'Stores',
      pcName: 'Dispatch PC',
      pcCode: 'ST1'
    })
    expect(pcSettingsUpdateSchema.safeParse({ userName: '  ', pcName: 'x', pcCode: 'ST1' }).success).toBe(false)
    expect(pcSettingsUpdateSchema.safeParse({ userName: 'a', pcName: 'b', pcCode: 'ST1', admin: true }).success).toBe(
      false
    )
    expect(pcSettingsUpdateSchema.safeParse({ userName: 'a', pcName: 'b', pcCode: 'S' }).success).toBe(false)
    expect(pcSettingsUpdateSchema.safeParse({ userName: 'a', pcName: 'b', pcCode: 'ST-1' }).success).toBe(false)
  })
})
