import { HttpClient, HttpParams } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { map, Observable } from 'rxjs'
import { API_CALENDAR_CALENDARS, API_CALENDAR_CONFLICTS, API_CALENDAR_EVENTS } from '../calendar.constants'
import type {
  CalendarConflictResponse,
  CalendarEventDto,
  CalendarSource,
  ConflictCheckPayload,
  CreateCalendarEventPayload,
  UpdateCalendarEventPayload
} from '../interfaces/calendar.interface'
import { CalendarEventModel } from '../models/calendar-event.model'

@Injectable({ providedIn: 'root' })
export class CalendarService {
  private readonly http = inject(HttpClient)

  getCalendars(): Observable<CalendarSource[]> {
    return this.http.get<CalendarSource[]>(API_CALENDAR_CALENDARS)
  }

  /* `fromIso`/`toIso`: ISO 8601 instants with an offset (`toISOString()`), window of 180 days maximum.
     The query goes through HttpParams: the auth interceptor encodes a raw `?` placed in the url. */
  getEvents(fromIso: string, toIso: string): Observable<CalendarEventModel[]> {
    const params = new HttpParams().set('from', fromIso).set('to', toIso)
    return this.http.get<CalendarEventDto[]>(API_CALENDAR_EVENTS, { params }).pipe(map((events) => events.map((e) => new CalendarEventModel(e))))
  }

  getEvent(id: number): Observable<CalendarEventModel> {
    return this.http.get<CalendarEventDto>(this.eventUrl(id)).pipe(map((e) => new CalendarEventModel(e)))
  }

  /* Busy events overlapping a slot; a POST that reads only */
  getConflicts(payload: ConflictCheckPayload): Observable<CalendarConflictResponse> {
    return this.http.post<CalendarConflictResponse>(API_CALENDAR_CONFLICTS, payload)
  }

  create(payload: CreateCalendarEventPayload): Observable<CalendarEventModel> {
    return this.http.post<CalendarEventDto>(API_CALENDAR_EVENTS, payload).pipe(map((e) => new CalendarEventModel(e)))
  }

  update(id: number, payload: UpdateCalendarEventPayload): Observable<CalendarEventModel> {
    return this.http.patch<CalendarEventDto>(this.eventUrl(id), payload).pipe(map((e) => new CalendarEventModel(e)))
  }

  delete(id: number): Observable<void> {
    return this.http.delete<void>(this.eventUrl(id))
  }

  private eventUrl(id: number): string {
    return `${API_CALENDAR_EVENTS}/${id}`
  }
}
