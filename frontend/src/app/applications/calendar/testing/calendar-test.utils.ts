import type {
  CalendarCollaborativeSource,
  CalendarEventDto,
  CalendarPersonalSource,
  CalendarPreferenceFields,
  MaskedCalendarEventDto
} from '../interfaces/calendar.interface'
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
    calendarId: null,
    calendarName: 'Personal',
    calendarColor: '#1c68b0',
    role: null,
    createdBy: null,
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

export function makeMaskedEventDto(overrides: Partial<MaskedCalendarEventDto> = {}): MaskedCalendarEventDto {
  return {
    id: 1,
    calendarId: 3,
    calendarName: 'Team',
    calendarColor: '#ff0000',
    startAt: '2026-03-10T12:00:00.000Z',
    endAt: '2026-03-10T13:00:00.000Z',
    allDay: false,
    busyStatus: 'busy',
    canEdit: false,
    canDelete: false,
    masked: true,
    ...overrides
  }
}

export function makePreferences(overrides: Partial<CalendarPreferenceFields> = {}): CalendarPreferenceFields {
  return { visibleInOverlay: true, colorOverride: null, includeInConflictCheck: true, notifyOnEvents: false, ...overrides }
}

export function makePersonalSource(overrides: Partial<CalendarPersonalSource> = {}): CalendarPersonalSource {
  return {
    id: 'personal',
    scope: 'personal',
    calendarId: null,
    name: 'Personal',
    color: '#1c68b0',
    role: null,
    canCreate: true,
    canEdit: true,
    canDelete: true,
    isManager: false,
    conflictPolicy: 'warn',
    preferences: makePreferences(),
    ...overrides
  }
}

export function makeCollaborativeSource(calendarId: number, overrides: Partial<CalendarCollaborativeSource> = {}): CalendarCollaborativeSource {
  return {
    id: `cal:${calendarId}`,
    scope: 'collaborative',
    calendarId,
    name: `Calendar ${calendarId}`,
    color: '#ff0000',
    role: 2,
    canCreate: true,
    canEdit: true,
    canDelete: true,
    isManager: false,
    conflictPolicy: 'warn',
    linkedSpaceId: null,
    memberCount: 2,
    enabled: true,
    preferences: makePreferences(),
    ...overrides
  }
}
