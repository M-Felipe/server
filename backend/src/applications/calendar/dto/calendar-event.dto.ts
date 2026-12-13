import { z } from 'zod'
import { httpUrlSchema } from '../../../configuration/config.schema.js'
import { CALENDAR_BUSY_STATUS, CALENDAR_MAX_WINDOW_DAYS } from '../constants/calendar.js'
import { floorUTCDate, MS_PER_DAY, truncateToSeconds } from '../utils/dates.js'

// Exact instant (ISO 8601 with an explicit offset), used as-is for the listing window.
const isoInstantSchema = z.iso.datetime({ offset: true }).transform((value) => new Date(value))

// Event bounds are stored with a second precision (`datetime(0)`): milliseconds are dropped so that
// the value validated here is the value persisted (otherwise `.100`/`.900` could break the DB range CHECK).
const isoDateTimeToDateSchema = isoInstantSchema.transform(truncateToSeconds)

/*
  All-day date contract:
  - The client sends the calendar date as an UTC instant, i.e. `YYYY-MM-DDT00:00:00.000Z` (the frontend builds it with `Date.UTC`).
  - The server only takes the UTC calendar day of each bound (`floorUTCDate`) and stores `[startDay 00:00Z, endDay + 1 day 00:00Z)`.
  - A value with another offset (e.g. `2026-03-10T22:00:00-03:00`) is first converted to its UTC instant, so it may land on the next day:
    clients must not use offsets for all-day events.
  - `startAt` and `endAt` may be the same day (a single-day event).
*/

const hasValidRange = (value: { allDay: boolean; startAt: unknown; endAt: unknown }): boolean => {
  // Refinements also run when a field failed to parse (the raw value is kept), so guard against non-Date values.
  if (!(value.startAt instanceof Date) || !(value.endAt instanceof Date)) {
    return true
  }
  return value.allDay ? floorUTCDate(value.endAt).getTime() >= floorUTCDate(value.startAt).getTime() : value.endAt.getTime() > value.startAt.getTime()
}

const busyStatusSchema = z.enum(CALENDAR_BUSY_STATUS)

// `Intl` also accepts raw offsets (`+02:00`), which are not IANA timezone names.
const isIanaTimezone = (value: string): boolean => {
  if (!/^[A-Za-z]/.test(value)) {
    return false
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export const createCalendarEventSchema = z
  .object({
    title: z.string().trim().min(1).max(255),
    description: z.string().max(10_000).nullish(),
    location: z.string().max(255).nullish(),
    meetingUrl: httpUrlSchema.nullish(),
    startAt: isoDateTimeToDateSchema,
    endAt: isoDateTimeToDateSchema,
    // allDay normalization (inclusive date range) is applied by the manager, not here.
    allDay: z.boolean().default(false),
    // No default here: it depends on allDay and is resolved by the manager.
    busyStatus: busyStatusSchema.optional(),
    // Not persisted: writes the event even if it overlaps other busy events.
    ignoreConflicts: z.boolean().optional()
  })
  .refine(hasValidRange, {
    message: 'endAt must be after startAt',
    path: ['endAt']
  })

export type CreateCalendarEventDto = z.infer<typeof createCalendarEventSchema>

// The range is not validated here: it depends on the stored event (partial update) and on the allDay normalization,
// so the manager validates it once the new values are merged (400).
export const updateCalendarEventSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(10_000).nullish(),
    location: z.string().max(255).nullish(),
    meetingUrl: httpUrlSchema.nullish(),
    startAt: isoDateTimeToDateSchema.optional(),
    endAt: isoDateTimeToDateSchema.optional(),
    allDay: z.boolean().optional(),
    busyStatus: busyStatusSchema.optional(),
    ignoreConflicts: z.boolean().optional()
  })
  .refine((value) => Object.keys(value).some((key) => key !== 'ignoreConflicts'), {
    message: 'At least one field must be provided'
  })

export type UpdateCalendarEventDto = z.infer<typeof updateCalendarEventSchema>

export const calendarConflictsSchema = z
  .object({
    startAt: isoDateTimeToDateSchema,
    endAt: isoDateTimeToDateSchema,
    allDay: z.boolean().default(false),
    busyStatus: busyStatusSchema.optional(),
    excludeEventId: z.number().int().positive().optional(),
    // Only validated for now: it will be used once calendars carry a timezone.
    timezone: z.string().max(64).refine(isIanaTimezone, { message: 'Invalid IANA timezone' }).optional()
  })
  .refine(hasValidRange, {
    message: 'endAt must be after startAt',
    path: ['endAt']
  })

export type CalendarConflictsDto = z.infer<typeof calendarConflictsSchema>

export const listCalendarEventsSchema = z
  .object({
    from: isoInstantSchema,
    to: isoInstantSchema
  })
  // Refinements also run when a field failed to parse (the raw string is kept), so guard against non-Date values.
  .refine((value) => !(value.from instanceof Date && value.to instanceof Date) || value.to > value.from, {
    message: 'to must be after from',
    path: ['to']
  })
  .refine(
    (value) =>
      !(value.from instanceof Date && value.to instanceof Date) || value.to.getTime() - value.from.getTime() <= CALENDAR_MAX_WINDOW_DAYS * MS_PER_DAY,
    {
      message: `The date range must not exceed ${CALENDAR_MAX_WINDOW_DAYS} days`,
      path: ['to']
    }
  )

export type ListCalendarEventsDto = z.infer<typeof listCalendarEventsSchema>
