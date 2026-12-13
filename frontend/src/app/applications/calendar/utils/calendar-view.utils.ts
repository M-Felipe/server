import {
  CALENDAR_DAYS_PER_WEEK,
  CALENDAR_GRID_WEEKS,
  CALENDAR_HOURS_PER_DAY,
  CALENDAR_MINUTES_PER_DAY,
  CALENDAR_WEEK_DEFAULT_SCROLL_HOUR,
  CALENDAR_WEEK_MIN_EVENT_MINUTES
} from '../calendar.constants'
import type { CalendarDayKey, CalendarGridCell } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import {
  addLocalDays,
  dayKeyOfLocalDate,
  dayKeyToLocalDate,
  formatDayLong,
  formatHourLabel,
  formatTime,
  formatWeekdayShort,
  getMonthGrid,
  getVisibleRange,
  getWeekDays,
  hourToTimeKey,
  isSameLocalDay,
  startOfLocalDay
} from './calendar-date.utils'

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

export interface CalendarWeekHourSlot {
  hour: number
  timeKey: string
  label: string
}

export interface CalendarWeekTimedEventLayout {
  event: CalendarEventModel
  timeLabel: string
  continuesBefore: boolean
  continuesAfter: boolean
  startMinutes: number
  endMinutes: number
  topPercent: number
  heightPercent: number
  laneIndex: number
  laneCount: number
  leftPercent: number
  widthPercent: number
}

export interface CalendarWeekDayColumn {
  cell: CalendarGridCell
  weekdayShort: string
  ariaLabel: string
  allDayEvents: CalendarDayEventDisplay[]
  visibleAllDayEvents: CalendarDayEventDisplay[]
  hiddenAllDayCount: number
  timedEvents: CalendarWeekTimedEventLayout[]
  totalEventCount: number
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

export function buildWeekHourSlots(locale?: string): CalendarWeekHourSlot[] {
  return Array.from({ length: CALENDAR_HOURS_PER_DAY }, (_, hour) => ({
    hour,
    timeKey: hourToTimeKey(hour),
    label: formatHourLabel(hour, locale)
  }))
}

interface RawTimedSegment {
  event: CalendarEventModel
  timeLabel: string
  continuesBefore: boolean
  continuesAfter: boolean
  startMinutes: number
  endMinutes: number
  visualStart: number
  visualEnd: number
  laneIndex: number
}

function finalizeTimedCluster(cluster: RawTimedSegment[], laneCount: number): CalendarWeekTimedEventLayout[] {
  return cluster.map((item) => ({
    event: item.event,
    timeLabel: item.timeLabel,
    continuesBefore: item.continuesBefore,
    continuesAfter: item.continuesAfter,
    startMinutes: item.startMinutes,
    endMinutes: item.endMinutes,
    topPercent: (item.visualStart / CALENDAR_MINUTES_PER_DAY) * 100,
    heightPercent: ((item.visualEnd - item.visualStart) / CALENDAR_MINUTES_PER_DAY) * 100,
    laneIndex: item.laneIndex,
    laneCount,
    leftPercent: (item.laneIndex / laneCount) * 100,
    widthPercent: 100 / laneCount
  }))
}

/*
  Clips timed events to the local day `[00:00, 24:00]` using wall-clock minutes so DST days stay aligned with the 24-hour ruler,
  enforces a minimum visible height (`CALENDAR_WEEK_MIN_EVENT_MINUTES`), and packs overlapping events into side-by-side lanes.
*/
export function layoutWeekDayTimedEvents(
  dayDate: Date,
  dayKey: CalendarDayKey,
  events: readonly CalendarEventModel[],
  locale?: string
): CalendarWeekTimedEventLayout[] {
  const dayStart = startOfLocalDay(dayDate)
  const dayEnd = addLocalDays(dayStart, 1)

  const segments: RawTimedSegment[] = events
    .filter((event) => !event.allDay && event.spansDay(dayKey))
    .map((event) => {
      const display = buildDayEventDisplay(event, dayKey, locale)
      const startMinutes =
        event.startAt <= dayStart ? 0 : event.startAt.getHours() * 60 + event.startAt.getMinutes() + event.startAt.getSeconds() / 60
      const endMinutes =
        event.endAt >= dayEnd ? CALENDAR_MINUTES_PER_DAY : event.endAt.getHours() * 60 + event.endAt.getMinutes() + event.endAt.getSeconds() / 60
      const clampedStart = Math.max(0, Math.min(CALENDAR_MINUTES_PER_DAY, startMinutes))
      const clampedEnd = Math.max(clampedStart, Math.min(CALENDAR_MINUTES_PER_DAY, endMinutes))
      const visualEnd = Math.min(CALENDAR_MINUTES_PER_DAY, Math.max(clampedEnd, clampedStart + CALENDAR_WEEK_MIN_EVENT_MINUTES))
      const visualStart = Math.max(0, Math.min(clampedStart, visualEnd - CALENDAR_WEEK_MIN_EVENT_MINUTES))

      return {
        event,
        timeLabel: display.timeLabel ?? display.multiDayRangeLabel ?? '',
        continuesBefore: display.continuesBefore,
        continuesAfter: display.continuesAfter,
        startMinutes: clampedStart,
        endMinutes: clampedEnd,
        visualStart,
        visualEnd,
        laneIndex: 0
      }
    })
    .sort(
      (a, b) =>
        a.visualStart - b.visualStart ||
        b.visualEnd - b.visualStart - (a.visualEnd - a.visualStart) ||
        a.event.startAt.getTime() - b.event.startAt.getTime() ||
        a.event.id - b.event.id
    )

  const layouts: CalendarWeekTimedEventLayout[] = []
  let cluster: RawTimedSegment[] = []
  let clusterMaxEnd = -1
  let laneEnds: number[] = []

  const flushCluster = () => {
    if (!cluster.length) return
    layouts.push(...finalizeTimedCluster(cluster, Math.max(1, laneEnds.length)))
    cluster = []
    clusterMaxEnd = -1
    laneEnds = []
  }

  for (const segment of segments) {
    if (cluster.length > 0 && segment.visualStart >= clusterMaxEnd) {
      flushCluster()
    }
    let assignedLane = laneEnds.findIndex((end) => end <= segment.visualStart)
    if (assignedLane === -1) {
      assignedLane = laneEnds.length
      laneEnds.push(segment.visualEnd)
    } else {
      laneEnds[assignedLane] = segment.visualEnd
    }
    segment.laneIndex = assignedLane
    cluster.push(segment)
    clusterMaxEnd = Math.max(clusterMaxEnd, segment.visualEnd)
  }
  flushCluster()

  return layouts
}

export function buildWeekColumns(
  anchorDate: Date,
  events: readonly CalendarEventModel[],
  maxVisibleAllDay: number,
  locale?: string,
  today: Date = new Date()
): CalendarWeekDayColumn[] {
  const cells = getWeekDays(anchorDate, today)
  return cells.map((cell) => {
    const allDayEvents = sortEventsForDay(events.filter((event) => event.allDay && event.spansDay(cell.dayKey))).map((event) =>
      buildDayEventDisplay(event, cell.dayKey, locale)
    )
    const visibleAllDayEvents = allDayEvents.slice(0, maxVisibleAllDay)
    const hiddenAllDayCount = Math.max(0, allDayEvents.length - visibleAllDayEvents.length)
    const timedEvents = layoutWeekDayTimedEvents(cell.date, cell.dayKey, events, locale)

    return {
      cell,
      weekdayShort: formatWeekdayShort(cell.date, locale),
      ariaLabel: formatDayLong(cell.date, locale),
      allDayEvents,
      visibleAllDayEvents,
      hiddenAllDayCount,
      timedEvents,
      totalEventCount: allDayEvents.length + timedEvents.length
    }
  })
}

export function getWeekInitialScrollHour(anchorDate: Date, now: Date = new Date()): number {
  const { start, end } = getVisibleRange('week', anchorDate)
  return now >= start && now < end ? now.getHours() : CALENDAR_WEEK_DEFAULT_SCROLL_HOUR
}
