import { HttpClient, HttpParams } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { map, Observable } from 'rxjs'
import {
  API_CALENDAR_CALENDARS,
  API_CALENDAR_COLLABORATIVE,
  API_CALENDAR_LEAVE,
  API_CALENDAR_CONFLICTS,
  API_CALENDAR_EVENTS,
  API_CALENDAR_PREFERENCES,
  CALENDAR_COLOR_DEFAULT,
  CALENDAR_CONFLICT_POLICY
} from '../calendar.constants'
import type {
  CalendarCollaborativeSource,
  CalendarCollaborativeSourceDto,
  CalendarDetailsDto,
  CalendarEventDto,
  CalendarEventListItemDto,
  CalendarPersonalSource,
  CalendarPersonalSourceDto,
  CalendarPreference,
  CalendarPreferenceFields,
  ConflictCheckPayload,
  ConflictCheckResponse,
  CreateCalendarEventPayload,
  CreateCalendarPayload,
  UpdateCalendarEventPayload,
  UpdateCalendarPayload,
  UpdateCalendarPreferencePayload
} from '../interfaces/calendar.interface'
import { CalendarEventModel } from '../models/calendar-event.model'

// The defaults of the API when nothing is stored (backend `preferenceFields`)
const toPreferenceFields = (source: Partial<CalendarPreferenceFields>): CalendarPreferenceFields => ({
  visibleInOverlay: source.visibleInOverlay ?? true,
  colorOverride: source.colorOverride ?? null,
  includeInConflictCheck: source.includeInConflictCheck ?? true,
  notifyOnEvents: source.notifyOnEvents ?? false
})

// The personal calendar is implicit: the API sends neither a color nor rights, its owner has them all
const toPersonalSource = (dto: CalendarPersonalSourceDto): CalendarPersonalSource => ({
  id: 'personal',
  scope: 'personal',
  calendarId: null,
  name: dto.name,
  color: CALENDAR_COLOR_DEFAULT,
  role: null,
  canCreate: dto.canCreate,
  canEdit: true,
  canDelete: true,
  isManager: dto.isManager,
  conflictPolicy: CALENDAR_CONFLICT_POLICY.WARN,
  preferences: toPreferenceFields(dto)
})

const toCollaborativeSource = (dto: CalendarCollaborativeSourceDto): CalendarCollaborativeSource => ({
  id: `cal:${dto.calendarId}`,
  scope: 'collaborative',
  calendarId: dto.calendarId,
  name: dto.name,
  color: dto.color,
  role: dto.role,
  canCreate: dto.canCreate,
  canEdit: dto.canEdit,
  canDelete: dto.canDelete,
  isManager: dto.isManager,
  conflictPolicy: dto.conflictPolicy,
  linkedSpaceId: dto.linkedSpaceId,
  memberCount: dto.memberCount,
  enabled: dto.enabled,
  preferences: toPreferenceFields(dto)
})

@Injectable({ providedIn: 'root' })
export class CalendarService {
  private readonly http = inject(HttpClient)

  // The personal calendar (empty for a guest)
  getCalendars(): Observable<CalendarPersonalSource[]> {
    return this.http.get<CalendarPersonalSourceDto[]>(API_CALENDAR_CALENDARS).pipe(map((sources) => sources.map(toPersonalSource)))
  }

  getCollaborativeSources(): Observable<CalendarCollaborativeSource[]> {
    return this.http.get<CalendarCollaborativeSourceDto[]>(API_CALENDAR_COLLABORATIVE).pipe(map((sources) => sources.map(toCollaborativeSource)))
  }

  // A collaborative calendar with its members (refused to a free/busy member)
  getCalendar(id: number): Observable<CalendarDetailsDto> {
    return this.http.get<CalendarDetailsDto>(this.calendarUrl(id))
  }

  createCalendar(payload: CreateCalendarPayload): Observable<CalendarDetailsDto> {
    return this.http.post<CalendarDetailsDto>(API_CALENDAR_CALENDARS, payload)
  }

  // null: the user can no longer read the calendar after their own change
  updateCalendar(id: number, payload: UpdateCalendarPayload): Observable<CalendarDetailsDto | null> {
    return this.http.put<CalendarDetailsDto | null>(this.calendarUrl(id), payload)
  }

  // Disables the calendar; `deleteNow` (administrators only) removes it permanently
  deleteCalendar(id: number, deleteNow = false): Observable<void> {
    const params = deleteNow ? new HttpParams().set('deleteNow', true) : undefined
    return this.http.delete<void>(this.calendarUrl(id), { params })
  }

  leaveCalendar(id: number): Observable<void> {
    return this.http.post<void>(`${this.calendarUrl(id)}/${API_CALENDAR_LEAVE}`, null)
  }

  getPreferences(): Observable<CalendarPreference[]> {
    return this.http.get<CalendarPreference[]>(API_CALENDAR_PREFERENCES)
  }

  updatePreference(payload: UpdateCalendarPreferencePayload): Observable<CalendarPreference> {
    return this.http.put<CalendarPreference>(API_CALENDAR_PREFERENCES, payload)
  }

  /* `fromIso`/`toIso`: ISO 8601 instants with an offset (`toISOString()`), window of 180 days maximum.
     `calendarIds`: `personal` and/or collaborative calendar ids; absent or empty, the API lists the personal calendar.
     The query goes through HttpParams: the auth interceptor encodes a raw `?` placed in the url. */
  getEvents(fromIso: string, toIso: string, calendarIds?: readonly string[]): Observable<CalendarEventModel[]> {
    let params = new HttpParams().set('from', fromIso).set('to', toIso)
    if (calendarIds?.length) {
      params = params.set('calendarIds', calendarIds.join(','))
    }
    return this.http
      .get<CalendarEventListItemDto[]>(API_CALENDAR_EVENTS, { params })
      .pipe(map((events) => events.map((e) => new CalendarEventModel(e))))
  }

  getEvent(id: number): Observable<CalendarEventModel> {
    return this.http.get<CalendarEventDto>(this.eventUrl(id)).pipe(map((e) => new CalendarEventModel(e)))
  }

  /* Busy events overlapping a slot; a POST that reads only */
  getConflicts(payload: ConflictCheckPayload): Observable<ConflictCheckResponse> {
    return this.http.post<ConflictCheckResponse>(API_CALENDAR_CONFLICTS, payload)
  }

  create(payload: CreateCalendarEventPayload): Observable<CalendarEventModel> {
    return this.http.post<CalendarEventDto>(API_CALENDAR_EVENTS, payload).pipe(map((e) => new CalendarEventModel(e)))
  }

  update(id: number, payload: UpdateCalendarEventPayload): Observable<CalendarEventModel> {
    return this.http.patch<CalendarEventDto>(this.eventUrl(id), payload).pipe(map((e) => new CalendarEventModel(e)))
  }

  // `notifyMembers`: collaborative calendars only, same meaning as in the body of a creation or an update
  delete(id: number, notifyMembers?: boolean): Observable<void> {
    const params = notifyMembers === undefined ? undefined : new HttpParams().set('notifyMembers', notifyMembers)
    return this.http.delete<void>(this.eventUrl(id), { params })
  }

  private calendarUrl(id: number): string {
    return `${API_CALENDAR_CALENDARS}/${id}`
  }

  private eventUrl(id: number): string {
    return `${API_CALENDAR_EVENTS}/${id}`
  }
}
