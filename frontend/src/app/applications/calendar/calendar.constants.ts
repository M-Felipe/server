import type { LucideIcon } from '@lucide/angular'
import { LucideCalendar } from '@lucide/angular'
import {
  CALENDAR_BUSY_STATUS,
  CALENDAR_COLOR_DEFAULT,
  CALENDAR_CONFLICT_BLOCKED,
  CALENDAR_CONFLICT_POLICY,
  CALENDAR_CONFLICT_WARNING,
  CALENDAR_DESCRIPTION_MAX_LENGTH,
  CALENDAR_MAX_DISABLED_DAYS,
  CALENDAR_MAX_LIST_RESULTS,
  CALENDAR_MAX_WINDOW_DAYS,
  CALENDAR_NAME_MAX_LENGTH,
  CALENDAR_ROLE,
  CALENDAR_ROLE_ORDER,
  CALENDAR_SCOPE,
  CALENDAR_TIMEZONE_DEFAULT,
  type CalendarRole
} from '@sync-in-server/backend/src/applications/calendar/constants/calendar'
import { CALENDAR_ERROR, type CalendarErrorCode } from '@sync-in-server/backend/src/applications/calendar/constants/errors'
import { CALENDAR_ROUTE } from '@sync-in-server/backend/src/applications/calendar/constants/routes'
import { USER_PERMISSION } from '@sync-in-server/backend/src/applications/users/constants/user'
import type { AppMenu } from '../../layout/layout.interfaces'

export {
  CALENDAR_BUSY_STATUS,
  CALENDAR_COLOR_DEFAULT,
  CALENDAR_CONFLICT_BLOCKED,
  CALENDAR_CONFLICT_POLICY,
  CALENDAR_CONFLICT_WARNING,
  CALENDAR_DESCRIPTION_MAX_LENGTH,
  CALENDAR_ERROR,
  CALENDAR_MAX_DISABLED_DAYS,
  CALENDAR_MAX_LIST_RESULTS,
  CALENDAR_MAX_WINDOW_DAYS,
  CALENDAR_NAME_MAX_LENGTH,
  CALENDAR_ROLE,
  CALENDAR_ROLE_ORDER,
  CALENDAR_SCOPE,
  CALENDAR_TIMEZONE_DEFAULT
}

// Angular route segment (the router paths have no leading slash, like `USER_PATH.BASE`)
export const CALENDAR_PATH = {
  BASE: 'calendar'
} as const

export const CALENDAR_TITLE = 'Calendar'
export const CALENDAR_ICON: LucideIcon = LucideCalendar

export const CALENDAR_MENU: AppMenu = {
  id: USER_PERMISSION.CALENDAR,
  title: CALENDAR_TITLE,
  icon: CALENDAR_ICON,
  link: CALENDAR_PATH.BASE,
  matchLink: new RegExp(`^${CALENDAR_PATH.BASE}(?:[/?]|$)`),
  checks: [{ negate: true, prop: 'user', value: 'isLink' }],
  // The sidebar of the screen lists the submenus: one of them is displayed, a guest has no personal calendar
  submenus: [
    {
      id: USER_PERMISSION.CALENDAR,
      title: 'calendar_personal',
      icon: CALENDAR_ICON,
      link: CALENDAR_PATH.BASE,
      matchLink: new RegExp(`^${CALENDAR_PATH.BASE}(?:[/?]|$)`),
      checks: [{ negate: true, prop: 'user', value: 'isGuest' }]
    },
    {
      id: USER_PERMISSION.CALENDAR,
      title: CALENDAR_TITLE,
      icon: CALENDAR_ICON,
      link: CALENDAR_PATH.BASE,
      matchLink: new RegExp(`^${CALENDAR_PATH.BASE}(?:[/?]|$)`),
      checks: [{ negate: false, prop: 'user', value: 'isGuest' }]
    }
  ]
} as const

// API endpoints (the interceptor must receive the query string through `HttpParams`, never inside the url)
export const API_CALENDAR_CALENDARS = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.CALENDARS}`
export const API_CALENDAR_EVENTS = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.EVENTS}`
export const API_CALENDAR_CONFLICTS = `${API_CALENDAR_EVENTS}/${CALENDAR_ROUTE.CONFLICTS}`
export const API_CALENDAR_COLLABORATIVE = `${API_CALENDAR_CALENDARS}/${CALENDAR_ROUTE.COLLABORATIVE}`
export const API_CALENDAR_LEAVE = CALENDAR_ROUTE.LEAVE
export const API_CALENDAR_PREFERENCES = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.PREFERENCES}`

// Field limits: mirror `createCalendarEventSchema` (backend/src/applications/calendar/dto/calendar-event.dto.ts).
// They are copied because the DTO module imports zod and the server configuration.
export const CALENDAR_LIMITS = {
  TITLE_MAX_LENGTH: 255,
  DESCRIPTION_MAX_LENGTH: 10_000,
  LOCATION_MAX_LENGTH: 255,
  MEETING_URL_MAX_LENGTH: 2084
} as const

export const CALENDAR_VIEW_MODE = {
  MONTH: 'month',
  WEEK: 'week',
  LIST: 'list'
} as const

export const CALENDAR_DEFAULT_VIEW_MODE = CALENDAR_VIEW_MODE.MONTH
export const CALENDAR_VIEW_MODES: readonly string[] = Object.values(CALENDAR_VIEW_MODE)

export const CALENDAR_STORAGE_KEY = {
  VIEW_MODE: 'calendarViewMode',
  SOURCES_PANEL: 'calendarSourcesPanel'
} as const

// Below this width the "My calendars" panel is a dialog instead of a side column
export const CALENDAR_COMPACT_QUERY = '(max-width: 991.98px)'

/* Colors a user may give to a calendar: mid tones, readable as a marker on both the light and the dark theme.
   Lowercase #rrggbb, the format of the API. */
export const CALENDAR_COLOR_SWATCHES = [
  { value: '#2f7fd0', labelKey: 'calendar_color_blue' },
  { value: '#0f8b8d', labelKey: 'calendar_color_teal' },
  { value: '#2e8b47', labelKey: 'calendar_color_green' },
  { value: '#75801c', labelKey: 'calendar_color_olive' },
  { value: '#a86f00', labelKey: 'calendar_color_amber' },
  { value: '#cc5a1e', labelKey: 'calendar_color_orange' },
  { value: '#d24848', labelKey: 'calendar_color_red' },
  { value: '#c9458c', labelKey: 'calendar_color_pink' },
  { value: '#8a63c9', labelKey: 'calendar_color_purple' },
  { value: '#67778c', labelKey: 'calendar_color_slate' }
] as const

export const CALENDAR_ROLE_LABEL_KEYS: Record<CalendarRole, string> = {
  [CALENDAR_ROLE.FREE_BUSY]: 'calendar_role_free_busy',
  [CALENDAR_ROLE.VIEWER]: 'calendar_role_viewer',
  [CALENDAR_ROLE.EDITOR]: 'calendar_role_editor',
  [CALENDAR_ROLE.MANAGER]: 'calendar_role_manager'
}

// Message of each error code of the collaborative calendars API
export const CALENDAR_ERROR_LABEL_KEYS: Record<Exclude<CalendarErrorCode, 'move_not_allowed' | 'preference_not_found'>, string> = {
  [CALENDAR_ERROR.NO_MANAGER]: 'calendar_error_no_manager',
  [CALENDAR_ERROR.INVALID_MEMBER]: 'calendar_error_invalid_member',
  [CALENDAR_ERROR.DUPLICATE_MEMBER]: 'calendar_error_duplicate_member',
  [CALENDAR_ERROR.SPACE_ALREADY_LINKED]: 'calendar_error_space_linked',
  [CALENDAR_ERROR.FORBIDDEN]: 'calendar_error_forbidden',
  [CALENDAR_ERROR.NOT_FOUND]: 'calendar_error_not_found',
  [CALENDAR_ERROR.CALENDAR_DISABLED]: 'calendar_error_disabled'
}

// Conflicts listed by the event dialog (the API reports up to 10)
export const CALENDAR_MAX_SHOWN_CONFLICTS = 5

// The month grid is always 6 weeks (42 cells) starting on Sunday
export const CALENDAR_GRID_WEEKS = 6
export const CALENDAR_DAYS_PER_WEEK = 7
export const CALENDAR_GRID_DAYS = CALENDAR_GRID_WEEKS * CALENDAR_DAYS_PER_WEEK
export const CALENDAR_HOURS_PER_DAY = 24
export const CALENDAR_MINUTES_PER_DAY = CALENDAR_HOURS_PER_DAY * 60
export const CALENDAR_WEEK_DEFAULT_SCROLL_HOUR = 7
export const CALENDAR_WEEK_MIN_EVENT_MINUTES = 20

export const MS_PER_DAY = 24 * 60 * 60 * 1000

// Number of fetched windows kept in memory by the state service
export const CALENDAR_CACHE_SIZE = 6

export const CALENDAR_PERSONAL_ID = 'personal' as const
