import type {
  CalendarBusyStatus,
  CalendarConflictPolicy,
  CalendarRole,
  CalendarScope,
  CalendarSourceKey
} from '@sync-in-server/backend/src/applications/calendar/constants/calendar'
import type {
  CalendarEventCreator,
  CalendarSource as CalendarPersonalSourceDto
} from '@sync-in-server/backend/src/applications/calendar/interfaces/calendar-event-props.interface'
import type {
  CalendarPreferenceFields,
  CalendarPreferenceProps as CalendarPreference
} from '@sync-in-server/backend/src/applications/calendar/interfaces/calendar-preference-props.interface'
import type {
  CalendarDetails,
  CalendarMemberInput as CalendarMemberPayload,
  CalendarMemberProps,
  CalendarSourceProps as CalendarCollaborativeSourceDto
} from '@sync-in-server/backend/src/applications/calendar/interfaces/calendar-props.interface'
import type { CALENDAR_VIEW_MODE } from '../calendar.constants'

export type {
  CalendarBusyStatus,
  CalendarCollaborativeSourceDto,
  CalendarConflictPolicy,
  CalendarEventCreator,
  CalendarMemberPayload,
  CalendarPersonalSourceDto,
  CalendarPreference,
  CalendarPreferenceFields,
  CalendarRole,
  CalendarScope,
  CalendarSourceKey
}

export type CalendarViewMode = (typeof CALENDAR_VIEW_MODE)[keyof typeof CALENDAR_VIEW_MODE]

// Views the date utilities can compute a range for
export type CalendarRangeView = CalendarViewMode

// Calendar day, `YYYY-MM-DD` (lexicographic order equals chronological order)
export type CalendarDayKey = `${number}-${number}-${number}`

/*
  A calendar as the screen uses it. The API sends the preferences as flat fields of each source (`CalendarPersonalSourceDto`,
  `CalendarCollaborativeSourceDto`): the service groups them in `preferences`.
*/
interface CalendarSourceBase {
  id: CalendarSourceKey
  name: string
  color: string
  canCreate: boolean
  canEdit: boolean
  canDelete: boolean
  isManager: boolean
  conflictPolicy: CalendarConflictPolicy
  preferences: CalendarPreferenceFields
}

export interface CalendarPersonalSource extends CalendarSourceBase {
  id: 'personal'
  scope: 'personal'
  calendarId: null
  role: null
}

export interface CalendarCollaborativeSource extends CalendarSourceBase {
  id: `cal:${number}`
  scope: 'collaborative'
  calendarId: number
  role: CalendarRole
  linkedSpaceId: number | null
  memberCount: number
  // false: only listed to its managers and to administrators, read only
  enabled: boolean
}

export type CalendarSource = CalendarPersonalSource | CalendarCollaborativeSource

export type CalendarMemberDto = Omit<CalendarMemberProps, 'createdAt'> & { createdAt: string }

// A calendar with its members, as sent by the API (JSON: dates are ISO strings)
export type CalendarDetailsDto = Omit<CalendarDetails, 'disabledAt' | 'createdAt' | 'modifiedAt' | 'members'> & {
  disabledAt: string | null
  createdAt: string
  modifiedAt: string | null
  members: CalendarMemberDto[]
}

export interface CreateCalendarPayload {
  name: string
  description?: string | null
  color: string
  timezone: string
  conflictPolicy: CalendarConflictPolicy
  members: CalendarMemberPayload[]
}

// Only the changed fields; `members` replaces the stored list
export type UpdateCalendarPayload = Partial<CreateCalendarPayload> & { enabled?: boolean }

// Body of `PUT /preferences`: at least one preference besides the key
export type UpdateCalendarPreferencePayload = { sourceKey: CalendarSourceKey } & Partial<CalendarPreferenceFields>

// The occupied slot of an event, the only thing a free/busy member gets
interface CalendarEventSlotDto {
  id: number
  calendarId: number | null
  calendarName: string
  calendarColor: string
  startAt: string
  endAt: string
  allDay: boolean
  busyStatus: CalendarBusyStatus
  canEdit: boolean
  canDelete: boolean
}

// Event as it is sent by the API (JSON: dates are ISO strings)
export interface CalendarEventDto extends CalendarEventSlotDto {
  masked?: false
  title: string
  description: string | null
  location: string | null
  meetingUrl: string | null
  createdAt: string
  modifiedAt: string | null
  scope: CalendarScope
  role: CalendarRole | null
  createdBy?: CalendarEventCreator | null
}

export interface MaskedCalendarEventDto extends CalendarEventSlotDto {
  masked: true
}

export type CalendarEventListItemDto = CalendarEventDto | MaskedCalendarEventDto

// All-day events: `startAt`/`endAt` are `YYYY-MM-DDT00:00:00.000Z` (UTC calendar dates, end date inclusive)
export interface CreateCalendarEventPayload {
  // null or absent: the personal calendar
  calendarId?: number | null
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
  // Not stored, collaborative calendars only. true: every member; false: nobody; absent: the members who asked for it
  notifyMembers?: boolean
  // Not stored: IANA timezone of the personal all-day events in the conflict check
  timezone?: string
}

// Partial update, at least one field is required by the API (`calendarId` cannot move an event)
export type UpdateCalendarEventPayload = Partial<CreateCalendarEventPayload>

// Busy event overlapping a slot (all-day bounds follow the same UTC contract as the events)
export interface CalendarConflict {
  id: number
  calendarId: number | null
  calendarName: string
  calendarColor: string
  startAt: string
  endAt: string
  allDay: boolean
  busyStatus: CalendarBusyStatus
  // true for a free/busy member, who does not get the title
  masked: boolean
  title?: string
  // Not sent per event by the API: only the whole response tells whether it is blocking
  blocking?: boolean
}

export interface ConflictCheckPayload {
  // destination of the event, null or absent: the personal calendar
  calendarId?: number | null
  startAt: string
  endAt: string
  allDay?: boolean
  busyStatus?: CalendarBusyStatus
  excludeEventId?: number
  timezone?: string
}

// Answer of the conflicts check
export interface ConflictCheckResponse {
  // true when a conflicting event belongs to a `block` calendar: the write is refused even with `ignoreConflicts`
  blocking: boolean
  conflicts: CalendarConflict[]
}

// Body of the 409 of a write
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
