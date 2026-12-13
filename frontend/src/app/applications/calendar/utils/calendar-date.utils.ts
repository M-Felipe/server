import { CALENDAR_DAYS_PER_WEEK, CALENDAR_GRID_DAYS } from '../calendar.constants'
import type { CalendarDayKey, CalendarGridCell, CalendarRange, CalendarRangeView } from '../interfaces/calendar.interface'

const pad = (value: number, length = 2): string => String(value).padStart(length, '0')

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

// Calendar arithmetic (not `+ 24h`) so DST changes never shift the day
export function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

export function addLocalMonths(date: Date, months: number): Date {
  // Always anchored on the 1st: navigating from the 31st never skips a month
  return new Date(date.getFullYear(), date.getMonth() + months, 1)
}

export function dayKeyOfLocalDate(date: Date): CalendarDayKey {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` as CalendarDayKey
}

// UTC calendar date: used for all-day events, which are stored as UTC dates
export function dayKeyOfUtcDate(date: Date): CalendarDayKey {
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` as CalendarDayKey
}

// Local midnight of the day
export function dayKeyToLocalDate(dayKey: CalendarDayKey): Date {
  const [year, month, day] = dayKey.split('-').map(Number)
  const date = new Date(0)
  // `new Date(y, ...)` maps years 0..99 to 1900..1999
  date.setFullYear(year, month - 1, day)
  date.setHours(0, 0, 0, 0)
  return date
}

export function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/* 6 weeks (42 cells) starting on Sunday, covering the month of `anchorDate` */
export function getMonthGrid(anchorDate: Date, today: Date = new Date()): CalendarGridCell[] {
  const firstOfMonth = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1)
  const gridStart = addLocalDays(firstOfMonth, -firstOfMonth.getDay())
  const cells: CalendarGridCell[] = []
  for (let i = 0; i < CALENDAR_GRID_DAYS; i++) {
    const date = addLocalDays(gridStart, i)
    cells.push({
      date,
      dayKey: dayKeyOfLocalDate(date),
      isCurrentMonth: date.getMonth() === firstOfMonth.getMonth() && date.getFullYear() === firstOfMonth.getFullYear(),
      isToday: isSameLocalDay(date, today)
    })
  }
  return cells
}

/* 7 days starting on Sunday, covering the week of `anchorDate` */
export function getWeekDays(anchorDate: Date, today: Date = new Date()): CalendarGridCell[] {
  const { start } = getVisibleRange('week', anchorDate)
  const cells: CalendarGridCell[] = []
  for (let i = 0; i < CALENDAR_DAYS_PER_WEEK; i++) {
    const date = addLocalDays(start, i)
    cells.push({
      date,
      dayKey: dayKeyOfLocalDate(date),
      isCurrentMonth: true,
      isToday: isSameLocalDay(date, today)
    })
  }
  return cells
}

/* Visible range [start, end[ in local time */
export function getVisibleRange(view: CalendarRangeView, anchorDate: Date): CalendarRange {
  switch (view) {
    case 'month': {
      const grid = getMonthGrid(anchorDate)
      return { start: grid[0].date, end: addLocalDays(grid[0].date, CALENDAR_GRID_DAYS) }
    }
    case 'week': {
      const day = startOfLocalDay(anchorDate)
      const start = addLocalDays(day, -day.getDay())
      return { start, end: addLocalDays(start, CALENDAR_DAYS_PER_WEEK) }
    }
    case 'list':
      return {
        start: new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1),
        end: new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1)
      }
  }
}

/* Range sent to the API: ±1 day so events overlapping the visible edges (timezone, multi-day) are never missed */
export function getFetchRange(visibleRange: CalendarRange): CalendarRange {
  return { start: addLocalDays(visibleRange.start, -1), end: addLocalDays(visibleRange.end, 1) }
}

/* All-day contract: the calendar date (local picker date) is sent as an UTC instant `YYYY-MM-DDT00:00:00.000Z` */
export function toAllDayStartIso(localDate: Date): string {
  return new Date(Date.UTC(localDate.getFullYear(), localDate.getMonth(), localDate.getDate())).toISOString()
}

/* The end date is inclusive: the server adds the 24h (exclusive end) itself */
export function toAllDayEndIso(localDate: Date): string {
  return toAllDayStartIso(localDate)
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

/* `time` is `HH:mm`; returns a local Date with seconds and milliseconds set to 0 (null if `time` is invalid) */
export function combineDateAndTime(date: Date, time: string): Date | null {
  const match = TIME_PATTERN.exec(time ?? '')
  if (!match) return null
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), Number(match[1]), Number(match[2]), 0, 0)
}

/* `Intl` returns lowercase headings in some languages (pt, fr): CSS `capitalize` would also uppercase "de" */
export function capitalizeFirst(text: string, locale?: string): string {
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
}

export function formatMonthYear(date: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(date)
}

export function formatWeekRange(anchorDate: Date, locale?: string): string {
  const { start } = getVisibleRange('week', anchorDate)
  const lastDay = addLocalDays(start, CALENDAR_DAYS_PER_WEEK - 1)
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(start, lastDay)
}

export function formatWeekdayShort(date: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date)
}

export function formatDayLong(date: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}

export function formatTime(date: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date)
}

export function formatHourLabel(hour: number, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(2000, 0, 1, hour, 0, 0, 0))
}

export function hourToTimeKey(hour: number): string {
  return `${pad(hour)}:00`
}
