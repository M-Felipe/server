import { describe, expect, it } from 'vitest'
import type { CalendarDayKey } from '../interfaces/calendar.interface'
import { CalendarEventModel } from '../models/calendar-event.model'
import { makeEventDto, withTimeZone } from '../testing/calendar-test.utils'
import {
  addLocalDays,
  capitalizeFirst,
  combineDateAndTime,
  dayKeyOfLocalDate,
  dayKeyOfUtcDate,
  dayKeyToLocalDate,
  formatDayLong,
  formatHourLabel,
  formatMonthYear,
  formatTime,
  formatWeekdayShort,
  formatWeekRange,
  getFetchRange,
  getMonthGrid,
  getVisibleRange,
  getWeekDays,
  hourToTimeKey,
  startOfLocalDay,
  toAllDayEndIso,
  toAllDayStartIso
} from './calendar-date.utils'

const keys = (date: Date): CalendarDayKey[] => getMonthGrid(date, new Date(2000, 0, 1)).map((c) => c.dayKey)

describe('calendar date utils', () => {
  it('should run the tests in the requested time zone', () => {
    // Guards the time zone helper itself: the other tests would pass for the wrong reason otherwise
    expect(withTimeZone('Asia/Tokyo', () => new Date('2026-03-10T00:00:00.000Z').getHours())).toBe(9)
    expect(withTimeZone('America/Sao_Paulo', () => new Date('2026-03-10T00:00:00.000Z').getHours())).toBe(21)
  })

  describe('day keys', () => {
    it('should format local dates with zero padding', () => {
      expect(dayKeyOfLocalDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    })

    it('should read the UTC date for UTC day keys, whatever the local time zone', () => {
      const instant = new Date('2026-03-10T00:00:00.000Z')
      expect(withTimeZone('America/Sao_Paulo', () => dayKeyOfUtcDate(instant))).toBe('2026-03-10')
      expect(withTimeZone('America/Sao_Paulo', () => dayKeyOfLocalDate(instant))).toBe('2026-03-09')
    })

    it('should round-trip a day key to the local midnight', () => {
      const date = dayKeyToLocalDate('2026-12-31')
      expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([2026, 11, 31, 0])
      expect(dayKeyOfLocalDate(date)).toBe('2026-12-31')
    })

    it('should add local days across a month and a year boundary', () => {
      expect(dayKeyOfLocalDate(addLocalDays(new Date(2026, 11, 31), 1))).toBe('2027-01-01')
      expect(dayKeyOfLocalDate(addLocalDays(new Date(2026, 2, 1), -1))).toBe('2026-02-28')
    })

    it('should keep calendar days when a DST change happens', () => {
      withTimeZone('America/New_York', () => {
        // 2026-03-08: 23h day
        expect(dayKeyOfLocalDate(addLocalDays(new Date(2026, 2, 7, 12), 2))).toBe('2026-03-09')
      })
    })
  })

  describe('getMonthGrid', () => {
    it.each([
      ['starting on a Sunday (Feb 2026)', new Date(2026, 1, 15), '2026-02-01'],
      ['starting on a Wednesday (Jul 2026)', new Date(2026, 6, 15), '2026-06-28'],
      ['starting on a Saturday (Aug 2026)', new Date(2026, 7, 15), '2026-07-26']
    ])('should build 7x6 cells beginning on Sunday for a month %s', (_label, anchor, firstCell) => {
      const grid = getMonthGrid(anchor)
      expect(grid).toHaveLength(42)
      expect(grid[0].dayKey).toBe(firstCell)
      expect(grid[0].date.getDay()).toBe(0)
      for (let week = 0; week < 6; week++) {
        expect(grid[week * 7].date.getDay()).toBe(0)
        expect(grid[week * 7 + 6].date.getDay()).toBe(6)
      }
      // consecutive days, no gap or duplicate
      expect(new Set(grid.map((c) => c.dayKey)).size).toBe(42)
      grid.slice(1).forEach((c, i) => expect(c.dayKey).toBe(dayKeyOfLocalDate(addLocalDays(grid[i].date, 1))))
    })

    it('should flag only the days of the anchor month as current month', () => {
      const grid = getMonthGrid(new Date(2026, 6, 20))
      expect(grid.filter((c) => c.isCurrentMonth)).toHaveLength(31)
      expect(grid.find((c) => c.isCurrentMonth).dayKey).toBe('2026-07-01')
      expect(grid.filter((c) => c.isCurrentMonth).at(-1).dayKey).toBe('2026-07-31')
    })

    it('should include 29 February in a leap year and not in a common year', () => {
      const leap = getMonthGrid(new Date(2024, 1, 10))
      expect(leap.filter((c) => c.isCurrentMonth)).toHaveLength(29)
      expect(leap[0].dayKey).toBe('2024-01-28')
      expect(keys(new Date(2026, 1, 10))).not.toContain('2026-02-29')
      expect(keys(new Date(2024, 1, 10))).toContain('2024-02-29')
    })

    it('should cross the year boundary with the right day keys', () => {
      const december = getMonthGrid(new Date(2026, 11, 31))
      expect(december[0].dayKey).toBe('2026-11-29')
      expect(december.at(-1).dayKey).toBe('2027-01-09')
      expect(december.at(-1).isCurrentMonth).toBe(false)
      const january = getMonthGrid(new Date(2026, 0, 1))
      expect(january[0].dayKey).toBe('2025-12-28')
      expect(january[0].isCurrentMonth).toBe(false)
    })

    it('should flag today only once, and only when it is visible', () => {
      const grid = getMonthGrid(new Date(2026, 6, 1), new Date(2026, 6, 14, 18, 30))
      expect(grid.filter((c) => c.isToday).map((c) => c.dayKey)).toEqual(['2026-07-14'])
      expect(getMonthGrid(new Date(2026, 6, 1), new Date(2030, 0, 1)).some((c) => c.isToday)).toBe(false)
    })
    it('should build 7 consecutive week days starting on Sunday and mark today', () => {
      const days = getWeekDays(new Date(2026, 11, 9, 15, 0), new Date(2026, 11, 12, 10, 0))
      expect(days).toHaveLength(7)
      expect(days[0].date.getDay()).toBe(0)
      expect(days.map((d) => d.dayKey)).toEqual(['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'])
      expect(days.filter((d) => d.isToday).map((d) => d.dayKey)).toEqual(['2026-12-12'])
      expect(days.every((d) => d.isCurrentMonth)).toBe(true)
    })
  })

  describe('ranges', () => {
    it('should use the whole grid as the month range', () => {
      const { start, end } = getVisibleRange('month', new Date(2026, 6, 20))
      expect(dayKeyOfLocalDate(start)).toBe('2026-06-28')
      expect(dayKeyOfLocalDate(end)).toBe('2026-08-09')
    })

    it('should use the first of the month to the first of the next month as the list range', () => {
      const { start, end } = getVisibleRange('list', new Date(2026, 11, 20))
      expect(dayKeyOfLocalDate(start)).toBe('2026-12-01')
      expect(dayKeyOfLocalDate(end)).toBe('2027-01-01')
    })

    it('should use Sunday to the next Sunday as the week range', () => {
      const { start, end } = getVisibleRange('week', new Date(2026, 6, 15, 10))
      expect(dayKeyOfLocalDate(start)).toBe('2026-07-12')
      expect(dayKeyOfLocalDate(end)).toBe('2026-07-19')
    })

    it('should pad the fetch range by one day on each side and stay inside the API window', () => {
      const visible = getVisibleRange('month', new Date(2026, 6, 20))
      const { start, end } = getFetchRange(visible)
      expect(dayKeyOfLocalDate(start)).toBe('2026-06-27')
      expect(dayKeyOfLocalDate(end)).toBe('2026-08-10')
      expect((end.getTime() - start.getTime()) / 86_400_000).toBeLessThanOrEqual(180)
    })
  })

  describe('all-day dates', () => {
    it.each(['America/Sao_Paulo', 'Asia/Tokyo', 'UTC'])('should send the calendar date as UTC midnight in %s', (timeZone) => {
      withTimeZone(timeZone, () => {
        const picked = new Date(2026, 2, 10)
        expect(toAllDayStartIso(picked)).toBe('2026-03-10T00:00:00.000Z')
        expect(toAllDayEndIso(new Date(2026, 2, 12, 23, 59))).toBe('2026-03-12T00:00:00.000Z')
      })
    })

    it.each(['America/Sao_Paulo', 'Asia/Tokyo'])('should not shift an all-day event to another day in %s', (timeZone) => {
      withTimeZone(timeZone, () => {
        const event = new CalendarEventModel(makeEventDto({ allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-11T00:00:00.000Z' }))
        expect([event.startDayKey, event.endDayKey]).toEqual(['2026-03-10', '2026-03-10'])
        expect(event.isMultiDay).toBe(false)
      })
    })

    it('should treat a multi-day all-day event as an inclusive date interval', () => {
      withTimeZone('Asia/Tokyo', () => {
        const event = new CalendarEventModel(makeEventDto({ allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-13T00:00:00.000Z' }))
        expect([event.startDayKey, event.endDayKey]).toEqual(['2026-03-10', '2026-03-12'])
        expect(event.isMultiDay).toBe(true)
        expect(event.spansDay('2026-03-09')).toBe(false)
        expect(event.spansDay('2026-03-10')).toBe(true)
        expect(event.spansDay('2026-03-12')).toBe(true)
        expect(event.spansDay('2026-03-13')).toBe(false)
      })
    })
  })

  describe('timed events', () => {
    it.each(['America/Sao_Paulo', 'Asia/Tokyo'])('should not leak into the next day when it ends exactly at 00:00 in %s', (timeZone) => {
      withTimeZone(timeZone, () => {
        const dto = makeEventDto({ startAt: new Date(2026, 2, 10, 20).toISOString(), endAt: new Date(2026, 2, 11, 0).toISOString() })
        const event = new CalendarEventModel(dto)
        expect([event.startDayKey, event.endDayKey]).toEqual(['2026-03-10', '2026-03-10'])
        expect(event.spansDay('2026-03-11')).toBe(false)
      })
    })

    it('should span two local days when it ends after midnight', () => {
      withTimeZone('America/Sao_Paulo', () => {
        const event = new CalendarEventModel(
          makeEventDto({ startAt: new Date(2026, 2, 10, 22).toISOString(), endAt: new Date(2026, 2, 11, 1).toISOString() })
        )
        expect([event.startDayKey, event.endDayKey]).toEqual(['2026-03-10', '2026-03-11'])
        expect(event.isMultiDay).toBe(true)
      })
    })

    it('should use the local day, not the UTC day, of an evening event', () => {
      withTimeZone('America/Sao_Paulo', () => {
        // 23:30 local on the 10th is already the 11th in UTC
        const event = new CalendarEventModel(
          makeEventDto({ startAt: new Date(2026, 2, 10, 23, 30).toISOString(), endAt: new Date(2026, 2, 10, 23, 45).toISOString() })
        )
        expect([event.startDayKey, event.endDayKey]).toEqual(['2026-03-10', '2026-03-10'])
      })
    })

    it('should never end before it starts when the data is inconsistent', () => {
      const event = new CalendarEventModel(makeEventDto({ startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T11:00:00.000Z' }))
      expect(event.endDayKey >= event.startDayKey).toBe(true)
    })
  })

  describe('combineDateAndTime', () => {
    it('should build a local date with seconds and milliseconds at zero', () => {
      const result = combineDateAndTime(new Date(2026, 2, 10, 17, 45, 33, 321), '09:05')
      expect(result).toEqual(new Date(2026, 2, 10, 9, 5, 0, 0))
    })

    it.each(['', '9:05', '24:00', '12:60', 'abc', null])('should return null for the invalid time %j', (time) => {
      expect(combineDateAndTime(new Date(2026, 2, 10), time as string)).toBeNull()
    })
  })

  describe('formatters', () => {
    const date = new Date(2026, 6, 4, 15, 5)

    it('should format with the locale received as a parameter', () => {
      expect(formatMonthYear(date, 'en-US')).toBe('July 2026')
      expect(formatMonthYear(date, 'pt-BR')).toBe('julho de 2026')
      expect(formatWeekdayShort(date, 'en-US')).toBe('Sat')
      expect(formatWeekdayShort(date, 'pt-BR').toLowerCase()).toContain('sáb')
      expect(formatDayLong(date, 'en-US')).toBe('Saturday, July 4, 2026')
    })

    it('should capitalize only the first letter of a heading', () => {
      expect(capitalizeFirst(formatMonthYear(date, 'pt-BR'), 'pt-BR')).toBe('Julho de 2026')
      expect(capitalizeFirst(formatDayLong(date, 'pt-BR'), 'pt-BR')).toBe('Sábado, 4 de julho de 2026')
      expect(capitalizeFirst(formatMonthYear(date, 'fr'), 'fr')).toBe('Juillet 2026')
      expect(capitalizeFirst(formatMonthYear(date, 'en-US'), 'en-US')).toBe('July 2026')
      expect(capitalizeFirst('')).toBe('')
    })

    it('should format the time of the day and hour labels', () => {
      expect(formatTime(date, 'en-US')).toMatch(/^03:05\s?PM$/)
      expect(formatTime(date, 'pt-BR')).toBe('15:05')
      expect(formatHourLabel(9, 'pt-BR')).toBe('09:00')
      expect(hourToTimeKey(7)).toBe('07:00')
    })

    it('should format week ranges within a month and across month/year boundaries', () => {
      expect(formatWeekRange(new Date(2026, 11, 9), 'pt-BR')).toContain('dezembro')
      expect(formatWeekRange(new Date(2026, 11, 9), 'pt-BR')).toContain('2026')
      expect(formatWeekRange(new Date(2026, 11, 1), 'en-US')).toContain('November')
      expect(formatWeekRange(new Date(2026, 11, 1), 'en-US')).toContain('December')
      expect(formatWeekRange(new Date(2026, 11, 31), 'en-US')).toContain('2027')
    })
  })

  it('should keep startOfLocalDay at local midnight', () => {
    const date = startOfLocalDay(new Date(2026, 2, 10, 17, 45, 33, 321))
    expect([date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()]).toEqual([0, 0, 0, 0])
  })
})
