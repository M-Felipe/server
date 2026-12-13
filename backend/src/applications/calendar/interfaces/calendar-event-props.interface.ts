import type { CalendarBusyStatus, CalendarConflictPolicy, CalendarRole, CalendarScope } from '../constants/calendar.js'
import type { CalendarPreferenceFields } from './calendar-preference-props.interface.js'

export interface CalendarSource extends Partial<CalendarPreferenceFields> {
  id: 'personal'
  scope: CalendarScope
  name: string
  canCreate: boolean
  isManager: boolean
}

/* A calendar holding events, as seen by one user. `calendarId` and `role` are null for the personal calendar. */
export interface CalendarEventSource {
  calendarId: number | null
  name: string
  color: string
  role: CalendarRole | null
  enabled: boolean
  // null for the personal calendar: the timezone of the request applies
  timezone: string | null
  conflictPolicy: CalendarConflictPolicy
}

export interface CalendarEventCreator {
  id: number
  login: string
  fullName: string
}

export interface CalendarEventProps {
  id: number
  calendarId: number | null
  calendarName: string
  calendarColor: string
  role: CalendarRole | null
  masked: false
  // null for a personal event, or when the author account no longer exists
  createdBy: CalendarEventCreator | null
  title: string
  description: string | null
  startAt: Date
  endAt: Date
  allDay: boolean
  busyStatus: CalendarBusyStatus
  location: string | null
  meetingUrl: string | null
  createdAt: Date
  modifiedAt: Date | null
  scope: CalendarScope
  canEdit: boolean
  canDelete: boolean
}

/* What a free/busy member gets: the occupied slot, never its content. */
export type MaskedCalendarEventProps = Pick<
  CalendarEventProps,
  'id' | 'calendarId' | 'calendarName' | 'calendarColor' | 'startAt' | 'endAt' | 'allDay' | 'busyStatus' | 'canEdit' | 'canDelete'
> & { masked: true }

export type CalendarEventListItem = CalendarEventProps | MaskedCalendarEventProps

export interface CalendarConflict {
  id: number
  calendarId: number | null
  calendarName: string
  calendarColor: string
  startAt: Date
  endAt: Date
  allDay: boolean
  busyStatus: CalendarBusyStatus
  // true for a free/busy member, who does not get the title
  masked: boolean
  title?: string
}

export interface CalendarConflicts {
  // true when a conflicting event belongs to a `block` calendar: the write is refused even with `ignoreConflicts`
  blocking: boolean
  conflicts: CalendarConflict[]
}
