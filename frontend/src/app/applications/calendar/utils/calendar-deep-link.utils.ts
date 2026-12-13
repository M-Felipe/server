import type { ParamMap } from '@angular/router'
import type { CalendarDayKey } from '../interfaces/calendar.interface'
import { dayKeyOfLocalDate, dayKeyToLocalDate } from './calendar-date.utils'

/* `calendar?calendarId=&eventId=&date=`, the link of the calendar notifications (backend `calendarPath`) */
export interface CalendarDeepLink {
  calendarId?: number
  eventId?: number
  date?: CalendarDayKey
}

function parseId(value: string | null): number | undefined {
  return value && /^[1-9]\d*$/.test(value) ? Number(value) : undefined
}

function parseDay(value: string | null): CalendarDayKey | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const day = value as CalendarDayKey
  // Rejects the days that do not exist (e.g. February 30th), which would roll over to another one
  return dayKeyOfLocalDate(dayKeyToLocalDate(day)) === day ? day : undefined
}

/* `null` when the url holds none of the parameters. Invalid values are left out, the link is then only cleared */
export function parseCalendarDeepLink(params: ParamMap): CalendarDeepLink | null {
  if (!['calendarId', 'eventId', 'date'].some((key) => params.has(key))) return null
  return { calendarId: parseId(params.get('calendarId')), eventId: parseId(params.get('eventId')), date: parseDay(params.get('date')) }
}
