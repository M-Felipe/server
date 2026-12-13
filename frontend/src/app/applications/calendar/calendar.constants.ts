import type { LucideIcon } from '@lucide/angular'
import { LucideCalendar } from '@lucide/angular'
import {
  CALENDAR_BUSY_STATUS,
  CALENDAR_CONFLICT_WARNING,
  CALENDAR_MAX_LIST_RESULTS,
  CALENDAR_MAX_WINDOW_DAYS,
  CALENDAR_SCOPE
} from '@sync-in-server/backend/src/applications/calendar/constants/calendar'
import { CALENDAR_ROUTE } from '@sync-in-server/backend/src/applications/calendar/constants/routes'
import { USER_PERMISSION } from '@sync-in-server/backend/src/applications/users/constants/user'
import type { AppMenu } from '../../layout/layout.interfaces'

export { CALENDAR_BUSY_STATUS, CALENDAR_CONFLICT_WARNING, CALENDAR_MAX_LIST_RESULTS, CALENDAR_MAX_WINDOW_DAYS, CALENDAR_SCOPE }

// Angular route segment (the router paths have no leading slash, like `USER_PATH.BASE`)
export const CALENDAR_PATH = {
  BASE: 'calendar'
} as const

export const CALENDAR_TITLE = 'Calendar'
export const CALENDAR_ICON: LucideIcon = LucideCalendar

export const CALENDAR_MENU: AppMenu = {
  id: USER_PERMISSION.PERSONAL_SPACE,
  title: CALENDAR_TITLE,
  icon: CALENDAR_ICON,
  link: CALENDAR_PATH.BASE,
  matchLink: new RegExp(`^${CALENDAR_PATH.BASE}(?:[/?]|$)`),
  checks: [
    { negate: true, prop: 'user', value: 'isLink' },
    { negate: true, prop: 'user', value: 'isGuest' }
  ],
  submenus: [
    {
      id: USER_PERMISSION.PERSONAL_SPACE,
      title: 'calendar_personal',
      icon: CALENDAR_ICON,
      link: CALENDAR_PATH.BASE,
      matchLink: new RegExp(`^${CALENDAR_PATH.BASE}(?:[/?]|$)`)
    }
  ]
} as const

// API endpoints (the interceptor must receive the query string through `HttpParams`, never inside the url)
export const API_CALENDAR_CALENDARS = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.CALENDARS}`
export const API_CALENDAR_EVENTS = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.EVENTS}`
export const API_CALENDAR_CONFLICTS = `${API_CALENDAR_EVENTS}/${CALENDAR_ROUTE.CONFLICTS}`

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
  VIEW_MODE: 'calendarViewMode'
} as const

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
