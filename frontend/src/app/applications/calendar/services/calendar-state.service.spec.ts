import { signal, WritableSignal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Observable, of, Subject, throwError } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreService } from '../../../store/store.service'
import type { UserType } from '../../users/interfaces/user.interface'
import { CALENDAR_STORAGE_KEY } from '../calendar.constants'
import type { CalendarSource } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { makeEvent } from '../testing/calendar-test.utils'
import { dayKeyOfLocalDate, getFetchRange, getVisibleRange } from '../utils/calendar-date.utils'
import { CalendarStateService } from './calendar-state.service'
import { CalendarService } from './calendar.service'

const PERSONAL: CalendarSource = { id: 'personal', scope: 'personal', name: 'Personal', canCreate: true, isManager: false }
const makeUser = (overrides: Partial<UserType> = {}): UserType => ({ id: 1, isLink: false, isGuest: false, ...overrides }) as UserType

// A controllable `getEvents`: every call returns its own Subject, so the tests decide when (and in which order) responses arrive
class FakeCalendarApi {
  readonly calls: { from: string; to: string; response$: Subject<CalendarEventModel[]> }[] = []
  readonly getCalendars = vi.fn(() => of([PERSONAL]))
  readonly getEvents = vi.fn((from: string, to: string) => {
    const response$ = new Subject<CalendarEventModel[]>()
    this.calls.push({ from, to, response$ })
    return response$.asObservable()
  })
  readonly create = vi.fn<(...args: unknown[]) => Observable<CalendarEventModel>>()
  readonly update = vi.fn<(...args: unknown[]) => Observable<CalendarEventModel>>()
  readonly delete = vi.fn<(...args: unknown[]) => Observable<void>>()

  respond(index: number, events: CalendarEventModel[]): void {
    this.calls[index].response$.next(events)
    this.calls[index].response$.complete()
  }
}

const fetchWindowOf = (anchor: Date, view: 'month' | 'week' | 'list' = 'month') => {
  const range = getFetchRange(getVisibleRange(view, anchor))
  return { from: range.start.toISOString(), to: range.end.toISOString() }
}

describe('CalendarStateService', () => {
  let api: FakeCalendarApi
  let user: WritableSignal<UserType>

  const setup = (initialUser: UserType | null = makeUser()) => {
    user = signal<UserType>(initialUser, { equal: () => false }) // same equality as the real store
    TestBed.configureTestingModule({
      providers: [
        { provide: CalendarService, useValue: api },
        { provide: StoreService, useValue: { user } }
      ]
    })
    const state = TestBed.inject(CalendarStateService)
    TestBed.tick()
    return state
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 6, 15, 12, 0))
    localStorage.clear()
    api = new FakeCalendarApi()
  })

  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
  })

  describe('loading', () => {
    it('should load the calendars and the padded month window of the current month', () => {
      const state = setup()
      expect(api.getCalendars).toHaveBeenCalledTimes(1)
      expect(state.calendars()).toEqual([PERSONAL])
      expect(api.getEvents).toHaveBeenCalledTimes(1)
      expect(api.calls[0]).toMatchObject(fetchWindowOf(new Date(2026, 6, 15)))
      expect(state.loading()).toBe(true)

      const event = makeEvent({ id: 5 })
      api.respond(0, [event])
      expect(state.events()).toEqual([event])
      expect(state.loading()).toBe(false)
      expect(state.error()).toBeNull()
    })

    it('should keep every request inside the 180 days window of the API', () => {
      setup()
      const { from, to } = api.calls[0]
      expect((Date.parse(to) - Date.parse(from)) / 86_400_000).toBeLessThanOrEqual(180)
    })

    it('should expose the error and no stale events when the request fails', () => {
      api.getEvents.mockImplementationOnce(() => throwError(() => ({ error: { message: 'Forbidden' }, status: 403 })))
      const state = setup()
      expect(state.error()).toBe('Forbidden')
      expect(state.events()).toEqual([])
      expect(state.loading()).toBe(false)
    })

    it('should clear the error on the next successful request', () => {
      api.getEvents.mockImplementationOnce(() => throwError(() => new Error('offline')))
      const state = setup()
      expect(state.error()).toBe('offline')
      state.next()
      TestBed.tick()
      expect(state.error()).toBeNull()
      expect(state.loading()).toBe(true)
    })

    it('should flag a truncated listing when the API cap is reached', () => {
      const state = setup()
      api.respond(
        0,
        Array.from({ length: 4999 }, (_, i) => makeEvent({ id: i + 1 }))
      )
      expect(state.truncated()).toBe(false)
      state.refresh()
      api.respond(
        1,
        Array.from({ length: 5000 }, (_, i) => makeEvent({ id: i + 1 }))
      )
      expect(state.truncated()).toBe(true)
    })

    it('should not load anything for a link user or a guest', () => {
      const state = setup(makeUser({ isGuest: true }))
      expect(api.getEvents).not.toHaveBeenCalled()
      expect(api.getCalendars).not.toHaveBeenCalled()
      state.refresh()
      expect(api.getEvents).not.toHaveBeenCalled()
    })
  })

  describe('navigation', () => {
    it('should go to the neighbour months, across the year boundary, always on the 1st', () => {
      const state = setup()
      state.setAnchor(new Date(2026, 11, 31))
      state.next()
      expect(dayKeyOfLocalDate(state.anchorDate())).toBe('2027-01-01')
      state.previous()
      state.previous()
      expect(dayKeyOfLocalDate(state.anchorDate())).toBe('2026-11-01')
    })

    it('should not skip a short month when moving from the 31st', () => {
      const state = setup()
      state.setAnchor(new Date(2026, 0, 31))
      state.next()
      expect(dayKeyOfLocalDate(state.anchorDate())).toBe('2026-02-01')
    })

    it('should go back to today', () => {
      const state = setup()
      state.setAnchor(new Date(2030, 4, 20, 18, 45))
      expect(state.anchorDate().getHours()).toBe(0)
      state.today()
      expect(dayKeyOfLocalDate(state.anchorDate())).toBe('2026-07-15')
    })

    it('should request the window of the new anchor', () => {
      const state = setup()
      state.next()
      TestBed.tick()
      expect(api.calls[1]).toMatchObject(fetchWindowOf(new Date(2026, 7, 1)))
    })

    it('should use the whole month as the window in list view and persist the view mode', () => {
      const state = setup()
      state.setView('list')
      TestBed.tick()
      expect(state.viewMode()).toBe('list')
      expect(localStorage.getItem(CALENDAR_STORAGE_KEY.VIEW_MODE)).toBe('list')
      expect(api.calls[1]).toMatchObject(fetchWindowOf(new Date(2026, 6, 15), 'list'))
    })

    it('should navigate by ±7 days in week view, persist week mode, and return to current week on today()', () => {
      const state = setup()
      state.setView('week')
      TestBed.tick()
      expect(state.viewMode()).toBe('week')
      expect(localStorage.getItem(CALENDAR_STORAGE_KEY.VIEW_MODE)).toBe('week')
      expect(api.calls[1]).toMatchObject(fetchWindowOf(new Date(2026, 6, 15), 'week'))

      state.next()
      TestBed.tick()
      expect(dayKeyOfLocalDate(state.anchorDate())).toBe('2026-07-22')
      expect(api.calls[2]).toMatchObject(fetchWindowOf(new Date(2026, 6, 22), 'week'))

      state.previous()
      state.previous()
      TestBed.tick()
      expect(dayKeyOfLocalDate(state.anchorDate())).toBe('2026-07-08')

      state.today()
      expect(dayKeyOfLocalDate(state.anchorDate())).toBe('2026-07-15')
    })

    it('should restore the persisted view mode (including week) and ignore an unknown one', () => {
      localStorage.setItem(CALENDAR_STORAGE_KEY.VIEW_MODE, 'week')
      expect(setup().viewMode()).toBe('week')

      TestBed.resetTestingModule()
      localStorage.setItem(CALENDAR_STORAGE_KEY.VIEW_MODE, 'list')
      api = new FakeCalendarApi()
      expect(setup().viewMode()).toBe('list')

      TestBed.resetTestingModule()
      localStorage.setItem(CALENDAR_STORAGE_KEY.VIEW_MODE, 'bogus')
      api = new FakeCalendarApi()
      expect(setup().viewMode()).toBe('month')
    })

    it('should ignore an invalid view mode', () => {
      const state = setup()
      state.setView('year' as never)
      expect(state.viewMode()).toBe('month')
      expect(localStorage.getItem(CALENDAR_STORAGE_KEY.VIEW_MODE)).toBeNull()
    })
  })

  describe('cache', () => {
    it('should serve a visited window from the cache without a request', () => {
      const state = setup()
      const july = [makeEvent({ id: 1 })]
      api.respond(0, july)
      state.next()
      TestBed.tick()
      api.respond(1, [makeEvent({ id: 2 })])
      expect(api.getEvents).toHaveBeenCalledTimes(2)

      state.previous()
      TestBed.tick()
      expect(api.getEvents).toHaveBeenCalledTimes(2)
      expect(state.events()).toEqual(july)
      expect(state.loading()).toBe(false)
    })

    it('should request again when refresh is called, even for a cached window', () => {
      const state = setup()
      api.respond(0, [makeEvent({ id: 1 })])
      state.refresh()
      expect(api.getEvents).toHaveBeenCalledTimes(2)
      expect(state.loading()).toBe(true)
      api.respond(1, [makeEvent({ id: 1, title: 'Fresh' })])
      expect(state.events()[0].title).toBe('Fresh')
    })

    it('should evict the least recently used window after 6 windows', () => {
      const state = setup()
      api.respond(0, [])
      for (let month = 1; month <= 6; month++) {
        state.setAnchor(new Date(2026, 6 + month, 1))
        TestBed.tick()
        api.respond(month, [])
      }
      expect(api.getEvents).toHaveBeenCalledTimes(7)

      // the most recent windows are still cached
      state.setAnchor(new Date(2026, 12, 1))
      TestBed.tick()
      expect(api.getEvents).toHaveBeenCalledTimes(7)

      // July (the oldest) was evicted
      state.setAnchor(new Date(2026, 6, 1))
      TestBed.tick()
      expect(api.getEvents).toHaveBeenCalledTimes(8)
    })

    it('should not evict a window that was used again recently', () => {
      const state = setup()
      api.respond(0, [])
      for (let month = 1; month <= 5; month++) {
        state.setAnchor(new Date(2026, 6 + month, 1))
        TestBed.tick()
        api.respond(month, [])
      }
      // touch July, then add one more window: August (the oldest untouched) is evicted instead
      state.setAnchor(new Date(2026, 6, 1))
      TestBed.tick()
      state.setAnchor(new Date(2026, 12, 1))
      TestBed.tick()
      api.respond(6, [])
      const callsBefore = api.getEvents.mock.calls.length
      state.setAnchor(new Date(2026, 6, 1))
      TestBed.tick()
      expect(api.getEvents.mock.calls.length).toBe(callsBefore)
      state.setAnchor(new Date(2026, 7, 1))
      TestBed.tick()
      expect(api.getEvents.mock.calls.length).toBe(callsBefore + 1)
    })
  })

  describe('refresh and screen entry', () => {
    it('should drop the other cached windows on refresh so that a removed event cannot come back', () => {
      const state = setup()
      api.respond(0, [makeEvent({ id: 1 })])
      state.next()
      TestBed.tick()
      api.respond(1, [])
      state.refresh()
      api.respond(2, [])

      state.previous()
      TestBed.tick()
      expect(api.getEvents).toHaveBeenCalledTimes(4)
      expect(api.calls[3]).toMatchObject(fetchWindowOf(new Date(2026, 6, 1)))
    })

    it('should not request anything twice when the screen is entered while loading', () => {
      api.getCalendars.mockReturnValue(new Subject<CalendarSource[]>() as never) // in flight, like the HTTP request
      user = signal<UserType>(makeUser())
      TestBed.configureTestingModule({
        providers: [
          { provide: CalendarService, useValue: api },
          { provide: StoreService, useValue: { user } }
        ]
      })
      const state = TestBed.inject(CalendarStateService)
      state.ensureLoaded() // before the effects of the new service ran, as in the component constructor
      TestBed.tick()
      state.ensureLoaded()
      expect(api.getEvents).toHaveBeenCalledTimes(1)
      expect(api.getCalendars).toHaveBeenCalledTimes(1)
    })

    it('should not request again when the screen is entered with the window already loaded', () => {
      const state = setup()
      api.respond(0, [makeEvent({ id: 1 })])
      state.ensureLoaded()
      expect(api.getEvents).toHaveBeenCalledTimes(1)
      expect(api.getCalendars).toHaveBeenCalledTimes(1)
    })

    it('should request the window again on entry after a failure', () => {
      api.getEvents.mockImplementationOnce(() => throwError(() => new Error('offline')))
      const state = setup()
      state.ensureLoaded()
      expect(api.getEvents).toHaveBeenCalledTimes(2)
      expect(state.error()).toBeNull()
      expect(state.loading()).toBe(true)
    })

    it.each([
      ['refresh', (state: CalendarStateService) => state.refresh()],
      ['ensureLoaded', (state: CalendarStateService) => state.ensureLoaded()]
    ])('should load the calendars again on %s when their request failed', (_name, act) => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      api.getCalendars.mockReturnValueOnce(throwError(() => new Error('offline')))
      const state = setup()
      expect(state.calendars()).toEqual([])

      act(state)
      expect(state.calendars()).toEqual([PERSONAL])
      expect(api.getCalendars).toHaveBeenCalledTimes(2)
      consoleError.mockRestore()
    })
  })

  describe('out of order responses', () => {
    it('should ignore the response of a window that is no longer displayed', () => {
      const state = setup()
      state.next()
      TestBed.tick()
      const august = [makeEvent({ id: 2 })]
      api.respond(1, august)
      api.respond(0, [makeEvent({ id: 1 })]) // July answers late
      expect(state.events()).toEqual(august)
      expect(state.loading()).toBe(false)
    })

    it('should not let a late response overwrite a window served from the cache', () => {
      const state = setup()
      const july = [makeEvent({ id: 1 })]
      api.respond(0, july)
      state.next()
      TestBed.tick() // August in flight
      state.previous()
      TestBed.tick() // back on July, from the cache
      api.respond(1, [makeEvent({ id: 2 })])
      expect(state.events()).toEqual(july)
      expect(state.loading()).toBe(false)
    })

    it('should not cache the discarded response', () => {
      const state = setup()
      state.next()
      TestBed.tick()
      api.respond(1, [makeEvent({ id: 2 })])
      api.respond(0, [makeEvent({ id: 1 })])
      state.previous()
      TestBed.tick()
      // July was never accepted: it is requested again
      expect(api.getEvents).toHaveBeenCalledTimes(3)
    })
  })

  describe('user change', () => {
    it('should clear everything and reload when another user signs in', () => {
      const state = setup()
      api.respond(0, [makeEvent({ id: 1 })])
      state.setView('list')
      state.next()
      TestBed.tick()
      expect(api.getEvents).toHaveBeenCalledTimes(2)

      user.set(makeUser({ id: 2 }))
      TestBed.tick()

      expect(state.events()).toEqual([])
      expect(state.error()).toBeNull()
      expect(dayKeyOfLocalDate(state.anchorDate())).toBe('2026-07-15')
      expect(api.getCalendars).toHaveBeenCalledTimes(2)
      // new user: nothing is served from the previous user's cache
      expect(api.getEvents).toHaveBeenCalledTimes(3)
      expect(api.calls[2]).toMatchObject(fetchWindowOf(new Date(2026, 6, 15), 'list'))
    })

    it('should drop the response that was in flight for the previous user', () => {
      const state = setup()
      user.set(makeUser({ id: 2 }))
      TestBed.tick()
      api.respond(0, [makeEvent({ id: 99, title: 'Previous user' })])
      expect(state.events()).toEqual([])
      api.respond(1, [makeEvent({ id: 1 })])
      expect(state.events().map((e) => e.id)).toEqual([1])
    })

    it('should drop the calendars of the previous user', () => {
      const calendars$ = new Subject<CalendarSource[]>()
      api.getCalendars.mockReturnValueOnce(calendars$ as never)
      const state = setup()
      user.set(makeUser({ id: 2 }))
      TestBed.tick()
      calendars$.next([{ ...PERSONAL, name: 'Previous user' }])
      expect(state.calendars()).toEqual([PERSONAL])
    })

    it('should clear everything and stop fetching on logout', () => {
      const state = setup()
      api.respond(0, [makeEvent({ id: 1 })])
      user.set(null)
      TestBed.tick()
      expect(state.events()).toEqual([])
      expect(state.calendars()).toEqual([])
      expect(state.loading()).toBe(false)
      expect(api.getEvents).toHaveBeenCalledTimes(1)
      state.refresh()
      expect(api.getEvents).toHaveBeenCalledTimes(1)
    })

    it('should not reset when the same user is set again (profile refresh)', () => {
      const state = setup()
      const july = [makeEvent({ id: 1 })]
      api.respond(0, july)
      user.set(makeUser({ id: 1 }))
      TestBed.tick()
      expect(state.events()).toEqual(july)
      expect(api.getEvents).toHaveBeenCalledTimes(1)
      expect(api.getCalendars).toHaveBeenCalledTimes(1)
    })

    it('should start loading when the user appears after the service was created', () => {
      const state = setup(null)
      expect(api.getEvents).not.toHaveBeenCalled()
      user.set(makeUser())
      TestBed.tick()
      expect(api.getEvents).toHaveBeenCalledTimes(1)
      expect(state.loading()).toBe(true)
    })
  })

  describe('mutations', () => {
    it('should add a created event in chronological order and invalidate the cache', () => {
      const state = setup()
      const early = makeEvent({ id: 1, startAt: '2026-07-10T09:00:00.000Z', endAt: '2026-07-10T10:00:00.000Z' })
      const late = makeEvent({ id: 2, startAt: '2026-07-20T09:00:00.000Z', endAt: '2026-07-20T10:00:00.000Z' })
      api.respond(0, [early, late])
      state.next()
      TestBed.tick()
      api.respond(1, [])
      state.previous()
      TestBed.tick() // July from the cache
      const created = makeEvent({ id: 3, startAt: '2026-07-15T09:00:00.000Z', endAt: '2026-07-15T10:00:00.000Z' })
      api.create.mockReturnValue(of(created))

      let result: CalendarEventModel
      state.createEvent({ title: 'x', startAt: 'a', endAt: 'b', allDay: false }).subscribe((e) => (result = e))

      expect(result).toBe(created)
      expect(state.events().map((e) => e.id)).toEqual([1, 3, 2])
      // the cache was dropped: August is requested again
      state.next()
      TestBed.tick()
      expect(api.getEvents).toHaveBeenCalledTimes(3)
    })

    it('should not add an event created outside the displayed window', () => {
      const state = setup()
      api.respond(0, [])
      api.create.mockReturnValue(of(makeEvent({ id: 3, startAt: '2027-01-15T09:00:00.000Z', endAt: '2027-01-15T10:00:00.000Z' })))
      state.createEvent({ title: 'x', startAt: 'a', endAt: 'b', allDay: false }).subscribe()
      expect(state.events()).toEqual([])
    })

    it('should replace an updated event, and remove it when it moves out of the window', () => {
      const state = setup()
      const original = makeEvent({ id: 1, title: 'Old', startAt: '2026-07-10T09:00:00.000Z', endAt: '2026-07-10T10:00:00.000Z' })
      api.respond(0, [original])
      api.update.mockReturnValueOnce(of(makeEvent({ id: 1, title: 'New', startAt: '2026-07-11T09:00:00.000Z', endAt: '2026-07-11T10:00:00.000Z' })))
      state.updateEvent(1, { title: 'New' }).subscribe()
      expect(state.events().map((e) => e.title)).toEqual(['New'])

      api.update.mockReturnValueOnce(of(makeEvent({ id: 1, title: 'New', startAt: '2027-01-11T09:00:00.000Z', endAt: '2027-01-11T10:00:00.000Z' })))
      state.updateEvent(1, { startAt: 'x' }).subscribe()
      expect(state.events()).toEqual([])
    })

    it('should remove a deleted event', () => {
      const state = setup()
      api.respond(0, [makeEvent({ id: 1 }), makeEvent({ id: 2 })])
      api.delete.mockReturnValue(of(undefined))
      state.deleteEvent(1).subscribe()
      expect(state.events().map((e) => e.id)).toEqual([2])
    })

    it('should leave the state untouched when the API rejects the mutation', () => {
      const state = setup()
      const july = [makeEvent({ id: 1 })]
      api.respond(0, july)
      api.delete.mockReturnValue(throwError(() => ({ status: 404 })))
      let status: number
      state.deleteEvent(1).subscribe({ error: (e) => (status = e.status) })
      expect(status).toBe(404)
      expect(state.events()).toEqual(july)
      // the cache is intact: no request when coming back to July
      state.next()
      TestBed.tick()
      api.respond(1, [])
      state.previous()
      TestBed.tick()
      expect(api.getEvents).toHaveBeenCalledTimes(2)
    })

    it('should request the window again when a mutation succeeds while a listing is in flight', () => {
      const state = setup() // listing in flight
      const created = makeEvent({ id: 3, startAt: '2026-07-15T09:00:00.000Z', endAt: '2026-07-15T10:00:00.000Z' })
      api.create.mockReturnValue(of(created))
      state.createEvent({ title: 'x', startAt: 'a', endAt: 'b', allDay: false }).subscribe()
      expect(api.getEvents).toHaveBeenCalledTimes(2)
      api.respond(0, []) // stale listing (started before the mutation), dropped
      expect(state.events().map((e) => e.id)).toEqual([3])
      api.respond(1, [created])
      expect(state.events().map((e) => e.id)).toEqual([3])
      expect(state.loading()).toBe(false)
    })

    it('should ignore the result of a mutation that finishes after the user changed', () => {
      const state = setup()
      api.respond(0, [])
      const response$ = new Subject<CalendarEventModel>()
      api.create.mockReturnValue(response$)
      state.createEvent({ title: 'x', startAt: 'a', endAt: 'b', allDay: false }).subscribe()
      user.set(makeUser({ id: 2 }))
      TestBed.tick()
      response$.next(makeEvent({ id: 3 }))
      expect(state.events()).toEqual([])
    })
  })
})
