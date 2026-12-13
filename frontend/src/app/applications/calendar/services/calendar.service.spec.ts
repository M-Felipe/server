import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CalendarEventModel } from '../models/calendar-event.model'
import { makeEventDto } from '../testing/calendar-test.utils'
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

  it('should get the calendars', () => {
    const calendars = [{ id: 'personal', scope: 'personal', name: 'Personal', canCreate: true, isManager: false }]
    let result: unknown
    service.getCalendars().subscribe((r) => (result = r))
    const req = http.expectOne('/api/app/calendar/calendars')
    expect(req.request.method).toBe('GET')
    req.flush(calendars)
    expect(result).toEqual(calendars)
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
})
