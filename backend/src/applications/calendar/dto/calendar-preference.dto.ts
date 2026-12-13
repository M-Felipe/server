import { z } from 'zod'
import { type CalendarSourceKey, PERSONAL_CALENDAR } from '../constants/calendar.js'
import { colorSchema } from './calendar.dto.js'

// `personal` or `cal:<id>`.
const sourceKeySchema = z
  .string()
  .regex(/^(personal|cal:[1-9]\d{0,14})$/, `Expected "${PERSONAL_CALENDAR.id}" or "cal:<id>"`)
  .transform((value) => value as CalendarSourceKey)

export const updateCalendarPreferenceSchema = z
  .object({
    sourceKey: sourceKeySchema,
    visibleInOverlay: z.boolean().optional(),
    // null restores the color of the calendar
    colorOverride: colorSchema.nullable().optional(),
    includeInConflictCheck: z.boolean().optional(),
    notifyOnEvents: z.boolean().optional()
  })
  .refine((value) => Object.entries(value).some(([key, field]) => key !== 'sourceKey' && field !== undefined), {
    message: 'At least one preference must be provided'
  })

export type UpdateCalendarPreferenceDto = z.infer<typeof updateCalendarPreferenceSchema>
