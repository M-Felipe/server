import type { CalendarSource } from '../interfaces/calendar-event-props.interface.js'

export const CALENDAR_SCOPE = {
  PERSONAL: 'personal'
} as const

export type CalendarScope = (typeof CALENDAR_SCOPE)[keyof typeof CALENDAR_SCOPE]

/* Availability of an event: only `busy` events take part in the conflict detection. */
export const CALENDAR_BUSY_STATUS = {
  BUSY: 'busy',
  FREE: 'free'
} as const

export type CalendarBusyStatus = (typeof CALENDAR_BUSY_STATUS)[keyof typeof CALENDAR_BUSY_STATUS]

/* Error code of the 409 returned when a busy event overlaps others; the client can resend with `ignoreConflicts`. */
export const CALENDAR_CONFLICT_WARNING = 'CALENDAR_CONFLICT_WARNING'

/* Hard cap on the number of conflicting events reported. */
export const CALENDAR_MAX_CONFLICT_RESULTS = 10

/* Maximum inclusive window allowed when listing events. */
export const CALENDAR_MAX_WINDOW_DAYS = 180

/* Hard cap on the number of events returned by a single listing (protects the API and the DB from unbounded results). */
export const CALENDAR_MAX_LIST_RESULTS = 5000

/* The personal calendar is implicit: it is derived from the owner, not stored in a table. */
export const PERSONAL_CALENDAR: CalendarSource = {
  id: 'personal',
  scope: CALENDAR_SCOPE.PERSONAL,
  name: 'Personal',
  canCreate: true,
  isManager: false
}
