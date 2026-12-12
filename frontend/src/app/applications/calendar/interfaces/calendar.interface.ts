import type { CalendarScope } from '@sync-in-server/backend/src/applications/calendar/constants/calendar'
import type { CalendarSource } from '@sync-in-server/backend/src/applications/calendar/interfaces/calendar-event-props.interface'
import type { CALENDAR_VIEW_MODE } from '../calendar.constants'

export type { CalendarScope, CalendarSource }

export type CalendarViewMode = (typeof CALENDAR_VIEW_MODE)[keyof typeof CALENDAR_VIEW_MODE]

// Views the date utilities can compute a range for ('week' is prepared but not exposed in the UI yet)
export type CalendarRangeView = CalendarViewMode | 'week'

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
}

// Partial update, at least one field is required by the API
export type UpdateCalendarEventPayload = Partial<CreateCalendarEventPayload>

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
