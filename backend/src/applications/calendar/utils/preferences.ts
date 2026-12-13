import { calendarSourceKey } from '../constants/calendar.js'
import type { CalendarPreferenceFields } from '../interfaces/calendar-preference-props.interface.js'
import type { CalendarUserPreference } from '../schemas/calendar.interface.js'

/* The preferences of a calendar source (null: the personal calendar), with the defaults when nothing is stored. */
export function preferenceFields(preferences: CalendarUserPreference[], calendarId: number | null): CalendarPreferenceFields {
  const sourceKey = calendarSourceKey(calendarId)
  const stored = preferences.find((preference) => preference.sourceKey === sourceKey)
  return {
    visibleInOverlay: stored?.visibleInOverlay ?? true,
    colorOverride: stored?.colorOverride ?? null,
    includeInConflictCheck: stored?.includeInConflictCheck ?? true,
    notifyOnEvents: stored?.notifyOnEvents ?? false
  }
}
