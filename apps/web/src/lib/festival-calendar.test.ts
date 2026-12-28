import { describe, expect, it } from 'vitest'
import { getTodayFestival, isChristmasDay, isMidAutumnDay, isNewYearDay, isSocialPublishFestival } from './festival-calendar'

describe('christmas theme window 12/24-12/26', () => {
  it('does not activate before 12/24', () => {
    expect(isChristmasDay('2026-12-23')).toBe(false)
    expect(getTodayFestival('2026-12-23')).toBeNull()
  })
  it('activates on 12/24 and 12/26 inclusive', () => {
    expect(isChristmasDay('2026-12-24')).toBe(true)
    expect(isChristmasDay('2026-12-25')).toBe(true)
    expect(isChristmasDay('2026-12-26')).toBe(true)
    expect(getTodayFestival('2026-12-24')?.id).toBe('christmas')
    expect(getTodayFestival('2026-12-26')?.id).toBe('christmas')
  })
  it('christmas turns off from 12/27, new year takes over', () => {
    expect(isChristmasDay('2026-12-27')).toBe(false)
    expect(getTodayFestival('2026-12-27')?.id).toBe('new-year')
    expect(getTodayFestival('2026-12-30')?.id).toBe('new-year')
    expect(getTodayFestival('2026-12-31')?.id).toBe('new-year')
  })
  it('recurs every year', () => {
    expect(isChristmasDay('2027-12-25')).toBe(true)
    expect(isChristmasDay('2027-12-27')).toBe(false)
  })
  it('christmas/new-year never trigger social auto-publish', () => {
    expect(isSocialPublishFestival('christmas')).toBe(false)
    expect(isSocialPublishFestival('new-year')).toBe(false)
    expect(isSocialPublishFestival('mid-autumn')).toBe(true)
  })
  it('mid-autumn does not regress', () => {
    expect(isMidAutumnDay('2026-09-25')).toBe(true)
    expect(getTodayFestival('2026-09-25')?.id).toBe('mid-autumn')
  })
})

describe('new year theme window 12/27-1/2', () => {
  it('activates 12/27 through 1/2 inclusive, every year', () => {
    for (const d of ['2026-12-27','2026-12-28','2026-12-31','2027-01-01','2027-01-02','2027-12-27','2027-12-31','2028-01-01']) {
      expect(isNewYearDay(d)).toBe(true)
      expect(getTodayFestival(d)?.id).toBe('new-year')
    }
  })
  it('off outside window', () => {
    expect(isNewYearDay('2026-12-26')).toBe(false)
    expect(isNewYearDay('2027-01-03')).toBe(false)
    expect(getTodayFestival('2027-01-03')).toBeNull()
    expect(getTodayFestival('2026-12-26')?.id).toBe('christmas')
  })
})
