import type { calendarMembers } from './calendar-members.schema.js'
import type { calendarUserPreferences } from './calendar-user-preferences.schema.js'
import type { calendars } from './calendars.schema.js'

export type Calendar = typeof calendars.$inferSelect
export type CalendarMember = typeof calendarMembers.$inferSelect
export type CalendarUserPreference = typeof calendarUserPreferences.$inferSelect
