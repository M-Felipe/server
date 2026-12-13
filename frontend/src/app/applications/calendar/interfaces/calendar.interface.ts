import type { CalendarBusyStatus, CalendarScope } from '@sync-in-server/backend/src/applications/calendar/constants/calendar'
import type { CalendarSource } from '@sync-in-server/backend/src/applications/calendar/interfaces/calendar-event-props.interface'
import type { CALENDAR_VIEW_MODE } from '../calendar.constants'

export type { CalendarBusyStatus, CalendarScope, CalendarSource }

export type CalendarViewMode = (typeof CALENDAR_VIEW_MODE)[keyof typeof CALENDAR_VIEW_MODE]

// Views the date utilities can compute a range for
export type CalendarRangeView = CalendarViewMode

// Calendar day, `YYYY-MM-DD` (lexicographic order equals chronological order)
export type CalendarDayKey = `${number}-${number}-${number}`

// Event as it is sent by the API (JSON: dates are ISO strings)
export interface CalendarEventDto {
  id: number
  title: string
  description: string | null
  startAt: string
  endAt: string
  allDay: boolean
  busyStatus: CalendarBusyStatus
  location: string | null
  meetingUrl: string | null
  createdAt: string
  modifiedAt: string | null
  scope: CalendarScope
  canEdit: boolean
  canDelete: boolean
}

// All-day events: `startAt`/`endAt` are `YYYY-MM-DDT00:00:00.000Z` (UTC calendar dates, end date inclusive)
export interface CreateCalendarEventPayload {
  title: string
  description?: string | null
  location?: string | null
  meetingUrl?: string | null
  startAt: string
  endAt: string
  allDay: boolean
  busyStatus?: CalendarBusyStatus
  // Not stored: writes the event even if it overlaps other busy events
  ignoreConflicts?: boolean
}

// Partial update, at least one field is required by the API
export type UpdateCalendarEventPayload = Partial<CreateCalendarEventPayload>

// Busy event overlapping a slot (all-day bounds follow the same UTC contract as the events)
export interface CalendarConflict {
  id: number
  title: string
  startAt: string
  endAt: string
  allDay: boolean
}

export interface ConflictCheckPayload {
  startAt: string
  endAt: string
  allDay?: boolean
  busyStatus?: CalendarBusyStatus
  excludeEventId?: number
  timezone?: string
}

// Answer of the conflicts check; also the body of the 409 of a write, along with its `code`
export interface CalendarConflictResponse {
  conflicts: CalendarConflict[]
  code?: string
}

// [start, end[ in local time
export interface CalendarRange {
  start: Date
  end: Date
}

export interface CalendarGridCell {
  date: Date
  dayKey: CalendarDayKey
  isCurrentMonth: boolean
  isToday: boolean
}

// An hour slot (`HH:mm`) or the all-day row of a day
export type CalendarSlotSelection = { day: CalendarDayKey; time: string; allDay?: never } | { day: CalendarDayKey; allDay: true; time?: never }
