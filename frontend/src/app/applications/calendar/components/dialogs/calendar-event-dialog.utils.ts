import { CALENDAR_BUSY_STATUS } from '../../calendar.constants'
import type {
  CalendarBusyStatus,
  CalendarDayKey,
  ConflictCheckPayload,
  CreateCalendarEventPayload,
  UpdateCalendarEventPayload
} from '../../interfaces/calendar.interface'
import type { CalendarEventModel } from '../../models/calendar-event.model'
import {
  combineDateAndTime,
  dayKeyOfLocalDate,
  dayKeyToLocalDate,
  formatDayLong,
  formatTime,
  startOfLocalDay,
  toAllDayEndIso,
  toAllDayStartIso
} from '../../utils/calendar-date.utils'
import { type CalendarRangeInput, normalizeMeetingUrl, validateCalendarRange } from '../../utils/calendar-validators.utils'

export const CALENDAR_DEFAULT_START_TIME = '09:00'
export const CALENDAR_DEFAULT_END_TIME = '10:00'

/* Raw value of the event form. Dates come from the datepicker (only the local calendar day matters), times are `HH:mm` */
export interface CalendarEventFormValue {
  // null: the personal calendar
  calendarId: number | null
  title: string
  allDay: boolean
  busyStatus: CalendarBusyStatus
  startDate: Date | null
  startTime: string
  endDate: Date | null
  endTime: string
  location: string
  meetingUrl: string
  description: string
}

export interface CalendarEventPeriod {
  startAt: string
  endAt: string
}

const pad = (value: number): string => String(value).padStart(2, '0')

const isValidDate = (value: Date | null | undefined): value is Date => value instanceof Date && !Number.isNaN(value.getTime())

export function toTimeString(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/* Same default as the server: an all-day event does not block the day */
export function defaultBusyStatus(allDay: boolean): CalendarBusyStatus {
  return allDay ? CALENDAR_BUSY_STATUS.FREE : CALENDAR_BUSY_STATUS.BUSY
}

/* IANA timezone of the browser, `undefined` when it cannot be told (the server then applies its own default) */
export function resolveTimeZone(): string | undefined {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
}

const timeZoneField = (timezone: string | undefined): { timezone?: string } => (timezone ? { timezone } : {})

/* Empty (or blank) optional text is stored as `null` */
function normalizeText(value: string | null | undefined): string | null {
  return (value ?? '').trim() || null
}

function normalizeDescription(value: string | null | undefined): string | null {
  // The description is kept as typed (line breaks, indentation); only a blank one is cleared
  return (value ?? '').trim() ? value : null
}

/*
  Initial form value.
  - edit: all-day dates are read from the inclusive UTC day keys (never from `new Date(event.startAt)`, which is shifted in local time);
    timed events use the local instants.
  - create: `day` (month cell clicked) starts at 09:00, otherwise the next full hour; `calendarId` is the preselected calendar.
  An event cannot change of calendar: in edit mode it is always the one of the event.
*/
export function buildInitialFormValue(
  event: CalendarEventModel | null,
  day: CalendarDayKey | null = null,
  now: Date = new Date(),
  time: string | null = null,
  allDay = false,
  calendarId: number | null = null
): CalendarEventFormValue {
  if (event) {
    const texts = {
      calendarId: event.calendarId,
      title: event.title,
      location: event.location ?? '',
      meetingUrl: event.meetingUrl ?? '',
      description: event.description ?? '',
      busyStatus: event.busyStatus
    }
    if (event.allDay) {
      return {
        ...texts,
        allDay: true,
        startDate: dayKeyToLocalDate(event.startDayKey),
        startTime: CALENDAR_DEFAULT_START_TIME,
        endDate: dayKeyToLocalDate(event.endDayKey),
        endTime: CALENDAR_DEFAULT_END_TIME
      }
    }
    return {
      ...texts,
      allDay: false,
      startDate: startOfLocalDay(event.startAt),
      startTime: toTimeString(event.startAt),
      endDate: startOfLocalDay(event.endAt),
      endTime: toTimeString(event.endAt)
    }
  }

  const texts = { calendarId, title: '', location: '', meetingUrl: '', description: '', busyStatus: defaultBusyStatus(false) }
  if (day) {
    const date = dayKeyToLocalDate(day)
    if (allDay) {
      // The times stay hidden; they are the ones offered if the switch is turned off
      return {
        ...texts,
        allDay: true,
        busyStatus: defaultBusyStatus(true),
        startDate: date,
        startTime: CALENDAR_DEFAULT_START_TIME,
        endDate: date,
        endTime: CALENDAR_DEFAULT_END_TIME
      }
    }
    const customStart = time ? combineDateAndTime(date, time) : null
    if (customStart) {
      const customEnd = new Date(
        customStart.getFullYear(),
        customStart.getMonth(),
        customStart.getDate(),
        customStart.getHours() + 1,
        customStart.getMinutes(),
        0,
        0
      )
      return {
        ...texts,
        allDay: false,
        startDate: startOfLocalDay(customStart),
        startTime: toTimeString(customStart),
        endDate: startOfLocalDay(customEnd),
        endTime: toTimeString(customEnd)
      }
    }
    return { ...texts, allDay: false, startDate: date, startTime: CALENDAR_DEFAULT_START_TIME, endDate: date, endTime: CALENDAR_DEFAULT_END_TIME }
  }
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1, 0, 0, 0)
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), start.getHours() + 1, 0, 0, 0)
  return {
    ...texts,
    allDay: false,
    startDate: startOfLocalDay(start),
    startTime: toTimeString(start),
    endDate: startOfLocalDay(end),
    endTime: toTimeString(end)
  }
}

/*
  A timed period ending at midnight (e.g. the 23:00 default slot) does not cover the day it ends on: the inclusive end day of the
  all-day version of that period is the previous one. Returns `null` when the end date must be kept.
*/
export function allDayEndBeforeMidnight({ startDate, endDate, endTime }: CalendarEventFormValue): Date | null {
  if (endTime !== '00:00' || !isValidDate(startDate) || !isValidDate(endDate)) return null
  if (dayKeyOfLocalDate(endDate) <= dayKeyOfLocalDate(startDate)) return null
  return new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() - 1)
}

/* The bounds to compare: calendar days for an all-day event, exact local instants otherwise (null when incomplete) */
export function toRangeInput(value: CalendarEventFormValue): CalendarRangeInput {
  if (value.allDay) {
    return {
      allDay: true,
      start: isValidDate(value.startDate) ? value.startDate : null,
      end: isValidDate(value.endDate) ? value.endDate : null
    }
  }
  return {
    allDay: false,
    start: isValidDate(value.startDate) ? combineDateAndTime(value.startDate, value.startTime) : null,
    end: isValidDate(value.endDate) ? combineDateAndTime(value.endDate, value.endTime) : null
  }
}

/*
  The `startAt`/`endAt` to send, or `null` when the period is incomplete or invalid.
  - all-day: `Date.UTC(y, m, d)` of the INCLUSIVE start and end days (the server stores the exclusive end itself); the same day is valid
  - timed: local date + time to UTC (`toISOString()`, always `Z`, seconds and milliseconds at 0); the end must be after the start
*/
export function resolvePeriod(value: CalendarEventFormValue): CalendarEventPeriod | null {
  const range = toRangeInput(value)
  if (!isValidDate(range.start) || !isValidDate(range.end) || validateCalendarRange(range)) return null
  return value.allDay
    ? { startAt: toAllDayStartIso(range.start), endAt: toAllDayEndIso(range.end) }
    : { startAt: range.start.toISOString(), endAt: range.end.toISOString() }
}

export function buildCreatePayload(value: CalendarEventFormValue, timezone = resolveTimeZone()): CreateCalendarEventPayload | null {
  const title = value.title.trim()
  const period = resolvePeriod(value)
  if (!title || !period) return null
  const payload: CreateCalendarEventPayload = {
    calendarId: value.calendarId,
    title,
    ...period,
    allDay: value.allDay,
    busyStatus: value.busyStatus,
    ...timeZoneField(timezone)
  }
  const location = normalizeText(value.location)
  const meetingUrl = normalizeMeetingUrl(value.meetingUrl)
  const description = normalizeDescription(value.description)
  if (location !== null) payload.location = location
  if (meetingUrl !== null) payload.meetingUrl = meetingUrl
  if (description !== null) payload.description = description
  return payload
}

const sameDay = (a: Date | null, b: Date | null): boolean =>
  (isValidDate(a) ? dayKeyOfLocalDate(a) : '') === (isValidDate(b) ? dayKeyOfLocalDate(b) : '')

/* Whether the period fields differ (times only matter while the event is not all-day) */
function isPeriodChanged(initial: CalendarEventFormValue, current: CalendarEventFormValue): boolean {
  if (initial.allDay !== current.allDay) return true
  if (!sameDay(initial.startDate, current.startDate) || !sameDay(initial.endDate, current.endDate)) return true
  return !current.allDay && (initial.startTime !== current.startTime || initial.endTime !== current.endTime)
}

/* Whether the occupied slot differs: its calendar (hence the rules applying to it), its period or its availability */
export function isSlotChanged(initial: CalendarEventFormValue, current: CalendarEventFormValue): boolean {
  return initial.calendarId !== current.calendarId || initial.busyStatus !== current.busyStatus || isPeriodChanged(initial, current)
}

/* Only a busy slot can conflict; an edition that keeps the slot is not checked (an accepted overlap stays editable) */
export function needsConflictCheck(initial: CalendarEventFormValue, current: CalendarEventFormValue, isEdit: boolean): boolean {
  return current.busyStatus === CALENDAR_BUSY_STATUS.BUSY && (!isEdit || isSlotChanged(initial, current))
}

/* Body of the conflicts check, or `null` when the period is incomplete or invalid */
export function buildConflictCheckPayload(
  value: CalendarEventFormValue,
  excludeEventId?: number,
  timezone = resolveTimeZone()
): ConflictCheckPayload | null {
  const period = resolvePeriod(value)
  if (!period) return null
  const payload: ConflictCheckPayload = {
    calendarId: value.calendarId,
    ...period,
    allDay: value.allDay,
    busyStatus: value.busyStatus,
    ...timeZoneField(timezone)
  }
  if (excludeEventId !== undefined) payload.excludeEventId = excludeEventId
  return payload
}

/* The user saw the conflicts and saves anyway */
export function withConflictOverride<T extends UpdateCalendarEventPayload>(payload: T, confirmed: boolean): T {
  return confirmed ? { ...payload, ignoreConflicts: true } : payload
}

/*
  Partial update (PATCH): only what differs from the initial snapshot. Returns `null` when there is nothing to send (never `{}`)
  or when the changed period is incomplete or invalid.
  - emptied optional texts are sent as `null`
  - the period travels as a pair: `startAt` + `endAt` together, and `allDay` too when it is toggled (the server re-normalizes the stored
    bounds according to the new `allDay`, so the three keys must describe the same period)
  - `busyStatus` is sent when it changes, and with every `allDay` toggle: the server would otherwise apply the default of the new mode
  - `calendarId` (unchanged, an event cannot be moved) and `timezone` only go along with a change: they are not one
*/
export function buildUpdatePayload(
  initial: CalendarEventFormValue,
  current: CalendarEventFormValue,
  timezone = resolveTimeZone()
): UpdateCalendarEventPayload | null {
  const payload: UpdateCalendarEventPayload = {}

  const title = current.title.trim()
  if (!title) return null
  if (title !== initial.title.trim()) payload.title = title

  const location = normalizeText(current.location)
  if (location !== normalizeText(initial.location)) payload.location = location
  const meetingUrl = normalizeMeetingUrl(current.meetingUrl)
  if (meetingUrl !== normalizeMeetingUrl(initial.meetingUrl)) payload.meetingUrl = meetingUrl
  const description = normalizeDescription(current.description)
  if (description !== normalizeDescription(initial.description)) payload.description = description

  if (isPeriodChanged(initial, current)) {
    const period = resolvePeriod(current)
    if (!period) return null
    payload.startAt = period.startAt
    payload.endAt = period.endAt
    if (initial.allDay !== current.allDay) payload.allDay = current.allDay
  }
  if (initial.busyStatus !== current.busyStatus || initial.allDay !== current.allDay) payload.busyStatus = current.busyStatus

  return Object.keys(payload).length ? { ...payload, calendarId: initial.calendarId, ...timeZoneField(timezone) } : null
}

/* Human readable period of an event (used by the delete confirmation); `locale` is the l10n language, e.g. `pt-BR` */
export function formatEventPeriod(
  event: Pick<CalendarEventModel, 'allDay' | 'startAt' | 'endAt' | 'startDayKey' | 'endDayKey' | 'isMultiDay'>,
  locale: string
): string {
  if (event.allDay) {
    const first = formatDayLong(dayKeyToLocalDate(event.startDayKey), locale)
    return event.isMultiDay ? `${first} – ${formatDayLong(dayKeyToLocalDate(event.endDayKey), locale)}` : first
  }
  const start = `${formatDayLong(event.startAt, locale)}, ${formatTime(event.startAt, locale)}`
  if (!event.isMultiDay) return `${start} – ${formatTime(event.endAt, locale)}`
  return `${start} – ${formatDayLong(event.endAt, locale)}, ${formatTime(event.endAt, locale)}`
}
