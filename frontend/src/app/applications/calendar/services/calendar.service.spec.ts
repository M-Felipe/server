import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CalendarEventModel } from '../models/calendar-event.model'
import { makeCollaborativeSource, makeEventDto, makeMaskedEventDto, makePersonalSource, makePreferences } from '../testing/calendar-test.utils'
import { CalendarService } from './calendar.service'

const EVENTS_URL = '/api/app/calendar/events'

describe('CalendarService', () => {
  let service: CalendarService
  let http: HttpTestingController

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] })
    service = TestBed.inject(CalendarService)
    http = TestBed.inject(HttpTestingController)
  })

  afterEach(() => http.verify())

  it('should get the personal calendar and group its preferences', () => {
    let result: unknown
    service.getCalendars().subscribe((r) => (result = r))
    const req = http.expectOne('/api/app/calendar/calendars')
    expect(req.request.method).toBe('GET')
    req.flush([{ id: 'personal', scope: 'personal', name: 'Personal', canCreate: true, isManager: false, ...makePreferences() }])
    expect(result).toEqual([makePersonalSource()])
  })

  it('should get the collaborative calendars and group their preferences', () => {
    const preferences = makePreferences({ visibleInOverlay: false, colorOverride: '#00ff00' })
    const { preferences: _, ...source } = makeCollaborativeSource(3, { linkedSpaceId: 7 })
    let result: unknown
    service.getCollaborativeSources().subscribe((r) => (result = r))
    const req = http.expectOne('/api/app/calendar/calendars/collaborative')
    expect(req.request.method).toBe('GET')
    req.flush([{ ...source, roleLabel: 'Editor', ...preferences }])
    expect(result).toEqual([makeCollaborativeSource(3, { linkedSpaceId: 7, preferences })])
  })

  it('should get the preferences', () => {
    const preferences = [{ sourceKey: 'cal:3', calendarId: 3, ...makePreferences() }]
    let result: unknown
    service.getPreferences().subscribe((r) => (result = r))
    const req = http.expectOne('/api/app/calendar/preferences')
    expect(req.request.method).toBe('GET')
    req.flush(preferences)
    expect(result).toEqual(preferences)
  })

  it('should update a preference with a PUT', () => {
    const payload = { sourceKey: 'cal:3' as const, colorOverride: null, visibleInOverlay: false }
    const stored = { calendarId: 3, ...makePreferences(), ...payload }
    let result: unknown
    service.updatePreference(payload).subscribe((r) => (result = r))
    const req = http.expectOne('/api/app/calendar/preferences')
    expect(req.request.method).toBe('PUT')
    expect(req.request.body).toEqual(payload)
    req.flush(stored)
    expect(result).toEqual(stored)
  })

  it('should send the calendars of a listing as one comma separated param', () => {
    service.getEvents('2026-03-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z', ['personal', '3', '5']).subscribe()
    const req = http.expectOne((r) => r.url === EVENTS_URL)
    expect(req.request.url).not.toContain('?')
    expect(req.request.params.getAll('calendarIds')).toEqual(['personal,3,5'])
    req.flush([])
  })

  it('should omit an empty calendar selection', () => {
    service.getEvents('2026-03-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z', []).subscribe()
    const req = http.expectOne((r) => r.url === EVENTS_URL)
    expect(req.request.params.has('calendarIds')).toBe(false)
    req.flush([])
  })

  it('should map the calendar, author and masking of the events', () => {
    const createdBy = { id: 2, login: 'john', fullName: 'John Doe' }
    let result: CalendarEventModel[]
    service.getEvents('2026-03-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z', ['3']).subscribe((r) => (result = r))
    http
      .expectOne((r) => r.url === EVENTS_URL)
      .flush([
        makeEventDto({ id: 1, calendarId: 3, calendarName: 'Team', calendarColor: '#ff0000', role: 2, scope: 'collaborative', createdBy }),
        makeMaskedEventDto({ id: 2, allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-11T00:00:00.000Z' })
      ])
    expect(result[0]).toMatchObject({ calendarId: 3, calendarName: 'Team', calendarColor: '#ff0000', role: 2, masked: false, createdBy })
    expect(result[1]).toMatchObject({
      calendarId: 3,
      masked: true,
      role: 0,
      scope: 'collaborative',
      title: '',
      description: null,
      location: null,
      meetingUrl: null,
      createdAt: null,
      createdBy: null
    })
    expect([result[1].startDayKey, result[1].endDayKey]).toEqual(['2026-03-10', '2026-03-10'])
  })

  it('should send the destination calendar and the timezone of the writes and conflict checks', () => {
    const slot = { startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z', calendarId: 3, timezone: 'America/Sao_Paulo' }
    service.getConflicts(slot).subscribe()
    service.create({ ...slot, title: 'x', allDay: false }).subscribe()
    service.update(4, slot).subscribe()

    const conflicts = http.expectOne(`${EVENTS_URL}/conflicts`)
    expect(conflicts.request.body).toEqual(slot)
    conflicts.flush({ blocking: false, conflicts: [] })
    const create = http.expectOne(EVENTS_URL)
    expect(create.request.body).toEqual({ ...slot, title: 'x', allDay: false })
    create.flush(makeEventDto())
    const update = http.expectOne(`${EVENTS_URL}/4`)
    expect(update.request.body).toEqual(slot)
    update.flush(makeEventDto({ id: 4 }))
  })
  it('should send the window through HttpParams and never inside the url', () => {
    const from = '2026-06-27T03:00:00.000Z'
    const to = '2026-08-10T03:00:00.000Z'
    service.getEvents(from, to).subscribe()
    const req = http.expectOne((r) => r.url === EVENTS_URL)
    expect(req.request.method).toBe('GET')
    // the auth interceptor encodes a `?` found in the url: the query must stay in the params
    expect(req.request.url).not.toContain('?')
    expect(req.request.params.get('from')).toBe(from)
    expect(req.request.params.get('to')).toBe(to)
    expect(req.request.urlWithParams).toBe(`${EVENTS_URL}?from=${from}&to=${to}`)
    req.flush([])
  })

  it('should map the events to models with Dates and inclusive day keys', () => {
    let result: CalendarEventModel[]
    service.getEvents('2026-03-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z').subscribe((r) => (result = r))
    http
      .expectOne((r) => r.url === EVENTS_URL)
      .flush([
        makeEventDto({
          id: 1,
          allDay: true,
          startAt: '2026-03-10T00:00:00.000Z',
          endAt: '2026-03-12T00:00:00.000Z',
          modifiedAt: '2026-03-02T10:00:00.000Z'
        }),
        makeEventDto({ id: 2, description: 'd', location: 'l', meetingUrl: 'https://meet.example.com' })
      ])
    expect(result).toHaveLength(2)
    expect(result[0]).toBeInstanceOf(CalendarEventModel)
    expect(result[0].startAt).toBeInstanceOf(Date)
    expect(result[0].modifiedAt).toEqual(new Date('2026-03-02T10:00:00.000Z'))
    expect([result[0].startDayKey, result[0].endDayKey]).toEqual(['2026-03-10', '2026-03-11'])
    expect(result[1]).toMatchObject({ id: 2, description: 'd', location: 'l', meetingUrl: 'https://meet.example.com', modifiedAt: null })
  })

  it('should get one event', () => {
    let result: CalendarEventModel
    service.getEvent(7).subscribe((r) => (result = r))
    const req = http.expectOne(`${EVENTS_URL}/7`)
    expect(req.request.method).toBe('GET')
    req.flush(makeEventDto({ id: 7 }))
    expect(result.id).toBe(7)
    expect(result.endAt).toBeInstanceOf(Date)
  })

  it('should create an event with a POST and map the response', () => {
    const payload = { title: 'New', startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z', allDay: false }
    let result: CalendarEventModel
    service.create(payload).subscribe((r) => (result = r))
    const req = http.expectOne(EVENTS_URL)
    expect(req.request.method).toBe('POST')
    expect(req.request.body).toEqual(payload)
    req.flush(makeEventDto({ id: 9, title: 'New' }))
    expect(result).toBeInstanceOf(CalendarEventModel)
    expect(result.id).toBe(9)
  })

  it('should update an event with a partial PATCH', () => {
    let result: CalendarEventModel
    service.update(4, { title: 'Renamed' }).subscribe((r) => (result = r))
    const req = http.expectOne(`${EVENTS_URL}/4`)
    expect(req.request.method).toBe('PATCH')
    expect(req.request.body).toEqual({ title: 'Renamed' })
    req.flush(makeEventDto({ id: 4, title: 'Renamed' }))
    expect(result.title).toBe('Renamed')
  })

  it('should delete an event and complete on 204', () => {
    let completed = false
    service.delete(4).subscribe({ complete: () => (completed = true) })
    const req = http.expectOne(`${EVENTS_URL}/4`)
    expect(req.request.method).toBe('DELETE')
    req.flush(null, { status: 204, statusText: 'No Content' })
    expect(completed).toBe(true)
  })

  it.each([true, false])('should send notifyMembers=%s as a query param of the deletion', (notifyMembers) => {
    service.delete(4, notifyMembers).subscribe()
    const req = http.expectOne((r) => r.url === `${EVENTS_URL}/4`)
    expect(req.request.method).toBe('DELETE')
    expect(req.request.params.get('notifyMembers')).toBe(String(notifyMembers))
    req.flush(null, { status: 204, statusText: 'No Content' })
  })

  it('should check the conflicts with a POST body, never with query params', () => {
    const payload = { startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z', allDay: false, excludeEventId: 4 }
    const conflicts = [{ id: 2, title: 'Daily', startAt: '2026-03-10T12:30:00.000Z', endAt: '2026-03-10T12:45:00.000Z', allDay: false }]
    let result: unknown
    service.getConflicts(payload).subscribe((r) => (result = r))
    const req = http.expectOne(`${EVENTS_URL}/conflicts`)
    expect(req.request.method).toBe('POST')
    expect(req.request.body).toEqual(payload)
    expect(req.request.params.keys()).toEqual([])
    req.flush({ conflicts })
    expect(result).toEqual({ conflicts })
  })

  it('should default a missing availability to busy', () => {
    let result: CalendarEventModel
    service.getEvent(7).subscribe((r) => (result = r))
    http.expectOne(`${EVENTS_URL}/7`).flush(makeEventDto({ id: 7, busyStatus: undefined }))
    expect(result.busyStatus).toBe('busy')
  })

  it('should propagate API errors', () => {
    let status: number
    service.create({ title: 'x', startAt: 'a', endAt: 'b', allDay: false }).subscribe({ error: (e) => (status = e.status) })
    http.expectOne(EVENTS_URL).flush({ message: 'bad' }, { status: 400, statusText: 'Bad Request' })
    expect(status).toBe(400)
  })

  it('should read, create and update a collaborative calendar', () => {
    const payload = { name: 'Team', color: '#2f7fd0', timezone: 'UTC', conflictPolicy: 'warn' as const, members: [{ userId: 1, role: 3 as const }] }
    service.getCalendar(3).subscribe()
    expect(http.expectOne('/api/app/calendar/calendars/3').request.method).toBe('GET')

    service.createCalendar(payload).subscribe()
    const create = http.expectOne('/api/app/calendar/calendars')
    expect(create.request.method).toBe('POST')
    expect(create.request.body).toEqual(payload)

    service.updateCalendar(3, { enabled: false }).subscribe()
    const update = http.expectOne('/api/app/calendar/calendars/3')
    expect(update.request.method).toBe('PUT')
    expect(update.request.body).toEqual({ enabled: false })
  })

  it('should delete a calendar, for good only when asked', () => {
    service.deleteCalendar(3).subscribe()
    const disable = http.expectOne('/api/app/calendar/calendars/3')
    expect(disable.request.method).toBe('DELETE')
    expect(disable.request.params.keys()).toEqual([])

    service.deleteCalendar(3, true).subscribe()
    const remove = http.expectOne((req) => req.url === '/api/app/calendar/calendars/3')
    expect(remove.request.params.get('deleteNow')).toBe('true')
  })

  it('should leave a calendar', () => {
    service.leaveCalendar(3).subscribe()
    expect(http.expectOne('/api/app/calendar/calendars/3/leave').request.method).toBe('POST')
  })
})
