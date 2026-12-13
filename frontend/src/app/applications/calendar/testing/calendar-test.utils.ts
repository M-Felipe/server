import type { CalendarEventDto } from '../interfaces/calendar.interface'
import { CalendarEventModel } from '../models/calendar-event.model'

/* Runs `fn` with another process time zone (Node re-reads `process.env.TZ` on assignment) */
export function withTimeZone<T>(timeZone: string, fn: () => T): T {
  const previous = process.env.TZ
  process.env.TZ = timeZone
  try {
    return fn()
  } finally {
    if (previous === undefined) {
      delete process.env.TZ
    } else {
      process.env.TZ = previous
    }
  }
}

export function makeEventDto(overrides: Partial<CalendarEventDto> = {}): CalendarEventDto {
  return {
    id: 1,
    title: 'Event',
    description: null,
    startAt: '2026-03-10T12:00:00.000Z',
    endAt: '2026-03-10T13:00:00.000Z',
    allDay: false,
    busyStatus: 'busy',
    location: null,
    meetingUrl: null,
    createdAt: '2026-03-01T00:00:00.000Z',
    modifiedAt: null,
    scope: 'personal',
    canEdit: true,
    canDelete: true,
    ...overrides
  }
}

export function makeEvent(overrides: Partial<CalendarEventDto> = {}): CalendarEventModel {
  return new CalendarEventModel(makeEventDto(overrides))
}
