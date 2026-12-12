import { CALENDAR_DAYS_PER_WEEK, CALENDAR_GRID_WEEKS } from '../calendar.constants'
import type { CalendarDayKey, CalendarGridCell } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { dayKeyOfLocalDate, dayKeyToLocalDate, formatDayLong, formatTime, getMonthGrid, isSameLocalDay } from './calendar-date.utils'

export const CALENDAR_DESKTOP_MAX_CHIPS = 3
export const CALENDAR_MOBILE_MAX_CHIPS = 2

export interface CalendarDayEventDisplay {
  event: CalendarEventModel
  isAllDayOnDay: boolean
  timeLabel: string | null
  chipTimeLabel: string | null
  multiDayRangeLabel: string | null
  continuesBefore: boolean
  continuesAfter: boolean
}

export interface CalendarMonthCellView {
  cell: CalendarGridCell
  allEvents: CalendarDayEventDisplay[]
  visibleEvents: CalendarDayEventDisplay[]
  hiddenCount: number
  ariaLabel: string
}

export interface CalendarListDayGroup {
  dayKey: CalendarDayKey
  date: Date
  isToday: boolean
  label: string
  items: CalendarDayEventDisplay[]
}

export function resolveIntlLocale(language: string | null | undefined): string | undefined {
  const trimmed = (language ?? '').trim()
  return trimmed || undefined
}

export function formatShortMonthDay(date: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(date)
}

/* Multi-day events and all-day events sit above single-day timed events so multi-day bars align visually across cells */
export function sortEventsForDay(events: readonly CalendarEventModel[]): CalendarEventModel[] {
  return [...events].sort((a, b) => {
    const aBanner = a.allDay || a.isMultiDay ? 1 : 0
    const bBanner = b.allDay || b.isMultiDay ? 1 : 0
    if (aBanner !== bBanner) return bBanner - aBanner
    if (aBanner === 1) {
      if (a.startDayKey !== b.startDayKey) return a.startDayKey < b.startDayKey ? -1 : 1
      if (a.endDayKey !== b.endDayKey) return a.endDayKey > b.endDayKey ? -1 : 1
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
    }
    return a.startAt.getTime() - b.startAt.getTime() || a.endAt.getTime() - b.endAt.getTime() || a.id - b.id
  })
}

export function filterCalendarEvents(events: readonly CalendarEventModel[], rawQuery: string): CalendarEventModel[] {
  const query = (rawQuery ?? '').trim().normalize('NFC').toLocaleLowerCase()
  if (!query) return [...events]
  return events.filter((event) =>
    [event.title, event.location, event.description].some((field) => field && field.normalize('NFC').toLocaleLowerCase().includes(query))
  )
}

/* Always derives calendar days from `startDayKey`/`endDayKey` via `dayKeyToLocalDate` so UTC all-day dates never shift in local timezones */
export function buildDayEventDisplay(event: CalendarEventModel, dayKey: CalendarDayKey, locale?: string): CalendarDayEventDisplay {
  const continuesBefore = event.startDayKey < dayKey
  const continuesAfter = event.endDayKey > dayKey
  const multiDayRangeLabel = event.isMultiDay
    ? `${formatShortMonthDay(dayKeyToLocalDate(event.startDayKey), locale)} – ${formatShortMonthDay(dayKeyToLocalDate(event.endDayKey), locale)}`
    : null

  if (event.allDay) {
    return {
      event,
      isAllDayOnDay: true,
      timeLabel: null,
      chipTimeLabel: null,
      multiDayRangeLabel,
      continuesBefore,
      continuesAfter
    }
  }

  if (!event.isMultiDay) {
    const start = formatTime(event.startAt, locale)
    const end = formatTime(event.endAt, locale)
    return {
      event,
      isAllDayOnDay: false,
      timeLabel: `${start} – ${end}`,
      chipTimeLabel: start,
      multiDayRangeLabel: null,
      continuesBefore: false,
      continuesAfter: false
    }
  }

  if (!continuesBefore) {
    const start = formatTime(event.startAt, locale)
    return {
      event,
      isAllDayOnDay: false,
      timeLabel: `${start} →`,
      chipTimeLabel: start,
      multiDayRangeLabel,
      continuesBefore: false,
      continuesAfter: true
    }
  }

  if (!continuesAfter) {
    const end = formatTime(event.endAt, locale)
    return {
      event,
      isAllDayOnDay: false,
      timeLabel: `→ ${end}`,
      chipTimeLabel: `→ ${end}`,
      multiDayRangeLabel,
      continuesBefore: true,
      continuesAfter: false
    }
  }

  return {
    event,
    isAllDayOnDay: true,
    timeLabel: null,
    chipTimeLabel: null,
    multiDayRangeLabel,
    continuesBefore: true,
    continuesAfter: true
  }
}

export function buildMonthWeeks(
  anchorDate: Date,
  events: readonly CalendarEventModel[],
  maxVisibleChips: number,
  locale?: string,
  today: Date = new Date()
): CalendarMonthCellView[][] {
  const cells = getMonthGrid(anchorDate, today)
  const cellViews: CalendarMonthCellView[] = cells.map((cell) => {
    const dayEvents = sortEventsForDay(events.filter((event) => event.spansDay(cell.dayKey))).map((event) =>
      buildDayEventDisplay(event, cell.dayKey, locale)
    )
    const visibleEvents = dayEvents.slice(0, maxVisibleChips)
    const hiddenCount = Math.max(0, dayEvents.length - visibleEvents.length)
    return {
      cell,
      allEvents: dayEvents,
      visibleEvents,
      hiddenCount,
      ariaLabel: formatDayLong(cell.date, locale)
    }
  })

  const weeks: CalendarMonthCellView[][] = []
  for (let weekIndex = 0; weekIndex < CALENDAR_GRID_WEEKS; weekIndex++) {
    const start = weekIndex * CALENDAR_DAYS_PER_WEEK
    weeks.push(cellViews.slice(start, start + CALENDAR_DAYS_PER_WEEK))
  }
  return weeks
}

/*
  Groups events for every covered day within the active month (`[1st, lastDay]`).
  Multi-day events appear on each covered day of the month with their range/continuation indicator so events crossing month boundaries remain visible.
*/
export function buildMonthDayGroups(
  anchorDate: Date,
  events: readonly CalendarEventModel[],
  locale?: string,
  today: Date = new Date()
): CalendarListDayGroup[] {
  const year = anchorDate.getFullYear()
  const month = anchorDate.getMonth()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const groups: CalendarListDayGroup[] = []

  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(year, month, day)
    const dayKey = dayKeyOfLocalDate(date)
    const matching = events.filter((event) => event.spansDay(dayKey))
    if (!matching.length) continue
    const items = sortEventsForDay(matching).map((event) => buildDayEventDisplay(event, dayKey, locale))
    groups.push({
      dayKey,
      date,
      isToday: isSameLocalDay(date, today),
      label: formatDayLong(date, locale),
      items
    })
  }

  return groups
}
