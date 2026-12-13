import { APP_BASE_ROUTE } from '../../applications.constants.js'

export const CALENDAR_ROUTE = {
  BASE: `${APP_BASE_ROUTE}/calendar`,
  CALENDARS: 'calendars',
  COLLABORATIVE: 'collaborative',
  LEAVE: 'leave',
  EVENTS: 'events',
  CONFLICTS: 'conflicts',
  PREFERENCES: 'preferences'
} as const
