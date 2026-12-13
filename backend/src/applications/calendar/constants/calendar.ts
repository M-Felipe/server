import type { CalendarSource } from '../interfaces/calendar-event-props.interface.js'

export const CALENDAR_SCOPE = {
  PERSONAL: 'personal',
  COLLABORATIVE: 'collaborative'
} as const

export type CalendarScope = (typeof CALENDAR_SCOPE)[keyof typeof CALENDAR_SCOPE]

/* Role of a member on a collaborative calendar: a higher value includes the rights of the lower ones.
   Managers can only be users: never a group or a guest. */
export const CALENDAR_ROLE = {
  FREE_BUSY: 0,
  VIEWER: 1,
  EDITOR: 2,
  MANAGER: 3
} as const

export type CalendarRole = (typeof CALENDAR_ROLE)[keyof typeof CALENDAR_ROLE]

/* From the least to the most privileged role. */
export const CALENDAR_ROLE_ORDER: readonly CalendarRole[] = [
  CALENDAR_ROLE.FREE_BUSY,
  CALENDAR_ROLE.VIEWER,
  CALENDAR_ROLE.EDITOR,
  CALENDAR_ROLE.MANAGER
]

export const CALENDAR_ROLE_LABELS: Record<CalendarRole, string> = {
  [CALENDAR_ROLE.FREE_BUSY]: 'Free/Busy',
  [CALENDAR_ROLE.VIEWER]: 'Viewer',
  [CALENDAR_ROLE.EDITOR]: 'Editor',
  [CALENDAR_ROLE.MANAGER]: 'Manager'
}

/* Roles allowed to create and edit the events of a calendar. */
export const CALENDAR_WRITE_ROLES: readonly CalendarRole[] = [CALENDAR_ROLE.EDITOR, CALENDAR_ROLE.MANAGER]

/* How a collaborative calendar reacts to overlapping busy events. */
export const CALENDAR_CONFLICT_POLICY = {
  WARN: 'warn',
  BLOCK: 'block'
} as const

export type CalendarConflictPolicy = (typeof CALENDAR_CONFLICT_POLICY)[keyof typeof CALENDAR_CONFLICT_POLICY]

export const CALENDAR_COLOR_DEFAULT = '#1c68b0'
export const CALENDAR_TIMEZONE_DEFAULT = 'UTC'
export const CALENDAR_NAME_MAX_LENGTH = 255
export const CALENDAR_DESCRIPTION_MAX_LENGTH = 500
export const CALENDAR_TIMEZONE_MAX_LENGTH = 64

/* Retention of a disabled calendar before it can be permanently deleted. */
export const CALENDAR_MAX_DISABLED_DAYS = 30

/* Identifies a calendar source: the implicit personal calendar or a collaborative one. */
export type CalendarSourceKey = 'personal' | `cal:${number}`

export function calendarSourceKey(calendarId: number | null): CalendarSourceKey {
  return calendarId === null ? 'personal' : `cal:${calendarId}`
}

/* Availability of an event: only `busy` events take part in the conflict detection.
   An all-day event is `free` unless asked otherwise, so by default it is not blocked by a `block` calendar, nor blocks. */
export const CALENDAR_BUSY_STATUS = {
  BUSY: 'busy',
  FREE: 'free'
} as const

export type CalendarBusyStatus = (typeof CALENDAR_BUSY_STATUS)[keyof typeof CALENDAR_BUSY_STATUS]

/* Error code of the 409 returned when a busy event overlaps others; the client can resend with `ignoreConflicts`. */
export const CALENDAR_CONFLICT_WARNING = 'CALENDAR_CONFLICT_WARNING'

/* Error code of the 409 returned when a busy event overlaps an event of a `block` calendar: it cannot be overridden. */
export const CALENDAR_CONFLICT_BLOCKED = 'CALENDAR_CONFLICT_BLOCKED'

/* Hard cap on the number of conflicting events reported, all calendars together; the blocking ones come first. */
export const CALENDAR_MAX_CONFLICT_RESULTS = 20

/* Maximum inclusive window allowed when listing events. */
export const CALENDAR_MAX_WINDOW_DAYS = 180

/* Hard cap on the number of events returned by a single listing (protects the API and the DB from unbounded results). */
export const CALENDAR_MAX_LIST_RESULTS = 5000

/* Hard cap on the number of sources requested by a single listing. */
export const CALENDAR_MAX_LIST_SOURCES = 100

/* The personal calendar is implicit: it is derived from the owner, not stored in a table. */
export const PERSONAL_CALENDAR: CalendarSource = {
  id: 'personal',
  scope: CALENDAR_SCOPE.PERSONAL,
  name: 'Personal',
  canCreate: true,
  isManager: false
}
