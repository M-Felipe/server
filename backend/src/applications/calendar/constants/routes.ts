import { APP_BASE_ROUTE } from '../../applications.constants.js'

export const CALENDAR_ROUTE = {
  BASE: `${APP_BASE_ROUTE}/calendar`,
  CALENDARS: 'calendars',
  EVENTS: 'events',
  CONFLICTS: 'conflicts'
} as const
