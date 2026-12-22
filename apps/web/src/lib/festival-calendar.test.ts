import { describe, expect, it } from 'vitest'
import { getTodayFestival, isChristmasDay, isMidAutumnDay, isSocialPublishFestival } from './festival-calendar'

describe('christmas theme window 12/24-12/30', () => {
  it('does not activate before 12/24', () => {
    expect(isChristmasDay('2026-12-23')).toBe(false)
    expect(getTodayFestival('2026-12-23')).toBeNull()
  })
  it('activates on 12/24 and 12/30 inclusive', () => {
    expect(isChristmasDay('2026-12-24')).toBe(true)
    expect(isChristmasDay('2026-12-25')).toBe(true)
    expect(isChristmasDay('2026-12-30')).toBe(true)
    expect(getTodayFestival('2026-12-24')?.id).toBe('christmas')
    expect(getTodayFestival('2026-12-30')?.id).toBe('christmas')
  })
  it('turns off from 12/31', () => {
    expect(isChristmasDay('2026-12-31')).toBe(false)
    expect(getTodayFestival('2026-12-31')).toBeNull()
    expect(getTodayFestival('2027-01-01')).toBeNull()
  })
  it('recurs every year', () => {
    expect(isChristmasDay('2027-12-25')).toBe(true)
  })
  it('christmas never triggers social auto-publish', () => {
    expect(isSocialPublishFestival('christmas')).toBe(false)
    expect(isSocialPublishFestival('mid-autumn')).toBe(true)
  })
  it('mid-autumn does not regress', () => {
    expect(isMidAutumnDay('2026-09-25')).toBe(true)
    expect(getTodayFestival('2026-09-25')?.id).toBe('mid-autumn')
  })
})
