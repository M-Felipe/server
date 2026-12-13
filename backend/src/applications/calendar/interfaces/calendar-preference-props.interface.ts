import type { CalendarSourceKey } from '../constants/calendar.js'
import type { CalendarUserPreference } from '../schemas/calendar.interface.js'

export type CalendarPreferenceFields = Pick<
  CalendarUserPreference,
  'visibleInOverlay' | 'colorOverride' | 'includeInConflictCheck' | 'notifyOnEvents'
>

/* calendarId is null for the personal calendar. */
export type CalendarPreferenceProps = { sourceKey: CalendarSourceKey; calendarId: number | null } & CalendarPreferenceFields
