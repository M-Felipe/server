import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { catchError, EMPTY, map, Observable, Subject, switchMap, tap } from 'rxjs'
import { StoreService } from '../../../store/store.service'
import {
  CALENDAR_CACHE_SIZE,
  CALENDAR_DEFAULT_VIEW_MODE,
  CALENDAR_MAX_LIST_RESULTS,
  CALENDAR_STORAGE_KEY,
  CALENDAR_VIEW_MODE,
  CALENDAR_VIEW_MODES
} from '../calendar.constants'
import type {
  CalendarRange,
  CalendarSource,
  CalendarViewMode,
  CreateCalendarEventPayload,
  UpdateCalendarEventPayload
} from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { addLocalMonths, getFetchRange, getVisibleRange, startOfLocalDay } from '../utils/calendar-date.utils'
import { CalendarService } from './calendar.service'

interface EventsRequest {
  key: string
  from: string
  to: string
  generation: number
}

const compareEvents = (a: CalendarEventModel, b: CalendarEventModel): number => a.startAt.getTime() - b.startAt.getTime() || a.id - b.id

@Injectable({ providedIn: 'root' })
export class CalendarStateService {
  private readonly store = inject(StoreService)
  private readonly calendarService = inject(CalendarService)
  private readonly destroyRef = inject(DestroyRef)

  private readonly _viewMode = signal<CalendarViewMode>(this.readStoredViewMode())
  private readonly _anchorDate = signal<Date>(startOfLocalDay(new Date()))
  private readonly _calendars = signal<CalendarSource[]>([])
  private readonly _events = signal<CalendarEventModel[]>([])
  private readonly _loading = signal(false)
  private readonly _error = signal<string | null>(null)

  readonly viewMode = this._viewMode.asReadonly()
  readonly anchorDate = this._anchorDate.asReadonly()
  readonly calendars = this._calendars.asReadonly()
  readonly events = this._events.asReadonly()
  readonly loading = this._loading.asReadonly()
  readonly error = this._error.asReadonly()
  // The API caps a listing: when the cap is reached some events of the window are missing
  readonly truncated = computed(() => this._events().length >= CALENDAR_MAX_LIST_RESULTS)
  readonly visibleRange = computed<CalendarRange>(() => getVisibleRange(this._viewMode(), this._anchorDate()))
  readonly fetchRange = computed<CalendarRange>(() => getFetchRange(this.visibleRange()))

  // Only a regular user (not a link or a guest) can use the personal calendar; the id changes on logout/impersonation without any reload
  private readonly userId = computed<number | null>(() => {
    const user = this.store.user()
    return user && !user.isLink && !user.isGuest ? user.id : null
  })

  // Fetched windows, most recently used last
  private readonly cache = new Map<string, CalendarEventModel[]>()
  private readonly eventsRequest$ = new Subject<EventsRequest | null>()
  // Incremented on every reset/mutation: a response started before is dropped
  private generation = 0
  // Incremented on reset only: a calendars response of the previous user is dropped
  private epoch = 0
  private lastUserId: number | null | undefined
  // Window of the events request in flight, and window the listed events belong to
  private pendingKey: string | null = null
  private loadedKey: string | null = null
  private calendarsPendingEpoch: number | null = null

  constructor() {
    this.eventsRequest$
      .pipe(
        switchMap((request) => (request === null ? EMPTY : this.fetchEvents(request))),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ request, events }) => {
        if (request.generation !== this.generation) return
        this.cacheSet(request.key, events)
        this.pendingKey = null
        this.loadedKey = request.key
        this._events.set(events)
        this._loading.set(false)
      })

    // Clears everything when the user changes (or disappears), before any fetch for the new user
    effect(() => {
      const userId = this.userId()
      untracked(() => {
        if (this.lastUserId !== undefined && this.lastUserId !== userId) {
          this.reset()
        }
        this.lastUserId = userId
        if (userId !== null) this.loadCalendars()
      })
    })

    // Fetches the window whenever the view, the anchor or the user changes
    effect(() => {
      const userId = this.userId()
      const range = this.fetchRange()
      untracked(() => {
        if (userId !== null) this.load(range, false)
      })
    })
  }

  setView(mode: CalendarViewMode): void {
    if (!CALENDAR_VIEW_MODES.includes(mode)) return
    this._viewMode.set(mode)
    try {
      localStorage.setItem(CALENDAR_STORAGE_KEY.VIEW_MODE, mode)
    } catch {
      // storage unavailable (private mode, quota): the preference is simply not persisted
    }
  }

  setAnchor(date: Date): void {
    this._anchorDate.set(startOfLocalDay(date))
  }

  previous(): void {
    this.shiftAnchor(-1)
  }

  next(): void {
    this.shiftAnchor(1)
  }

  today(): void {
    this.setAnchor(new Date())
  }

  /* Forces a new request for the current window; the other cached windows may be outdated too */
  refresh(): void {
    if (this.userId() === null) return
    if (!this._calendars().length) this.loadCalendars()
    this.cache.clear()
    this.load(this.fetchRange(), true)
  }

  /* Called when the screen is entered: requests only what is neither loaded nor on its way */
  ensureLoaded(): void {
    if (this.userId() === null) return
    if (!this._calendars().length) this.loadCalendars()
    const range = this.fetchRange()
    if (this.windowKey(range) !== this.loadedKey) this.load(range, false)
  }

  createEvent(payload: CreateCalendarEventPayload): Observable<CalendarEventModel> {
    return this.mutate(this.calendarService.create(payload), (event) => this.upsertLocal(event))
  }

  updateEvent(id: number, payload: UpdateCalendarEventPayload): Observable<CalendarEventModel> {
    return this.mutate(this.calendarService.update(id, payload), (event) => this.upsertLocal(event))
  }

  deleteEvent(id: number): Observable<void> {
    return this.mutate(this.calendarService.delete(id), () => this._events.update((events) => events.filter((e) => e.id !== id)))
  }

  private shiftAnchor(direction: 1 | -1): void {
    const anchor = this._anchorDate()
    // Month based views jump to the 1st of the neighbour month (never skips a short month)
    this._anchorDate.set(
      this._viewMode() === CALENDAR_VIEW_MODE.MONTH || this._viewMode() === CALENDAR_VIEW_MODE.LIST
        ? addLocalMonths(anchor, direction)
        : new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + direction * 7)
    )
  }

  private windowKey(range: CalendarRange): string {
    return `${range.start.toISOString()}|${range.end.toISOString()}`
  }

  private load(range: CalendarRange, force: boolean): void {
    const key = this.windowKey(range)
    const cached = force ? undefined : this.cacheGet(key)
    if (cached) {
      // A response still in flight for another window must not replace this one
      this.eventsRequest$.next(null)
      this.pendingKey = null
      this.loadedKey = key
      this._events.set(cached)
      this._error.set(null)
      this._loading.set(false)
      return
    }
    // Already on its way
    if (!force && this.pendingKey === key) return
    this.pendingKey = key
    this._loading.set(true)
    this._error.set(null)
    this.eventsRequest$.next({ key, from: range.start.toISOString(), to: range.end.toISOString(), generation: this.generation })
  }

  private fetchEvents(request: EventsRequest): Observable<{ request: EventsRequest; events: CalendarEventModel[] }> {
    return this.calendarService.getEvents(request.from, request.to).pipe(
      map((events) => ({ request, events })),
      catchError((e) => {
        if (request.generation === this.generation) {
          this.pendingKey = null
          this.loadedKey = null
          this._events.set([])
          this._error.set(e?.error?.message ?? e?.message ?? 'Unable to load the events')
          this._loading.set(false)
        }
        return EMPTY
      })
    )
  }

  private loadCalendars(): void {
    const epoch = this.epoch
    // Already on its way (a request of a previous user does not count)
    if (this.calendarsPendingEpoch === epoch) return
    this.calendarsPendingEpoch = epoch
    this.calendarService.getCalendars().subscribe({
      next: (calendars) => {
        if (epoch !== this.epoch) return
        this.calendarsPendingEpoch = null
        this._calendars.set(calendars)
      },
      error: (e) => {
        if (epoch === this.epoch) this.calendarsPendingEpoch = null
        console.error(e)
      }
    })
  }

  /* A successful mutation invalidates the cached windows; the visible one is patched locally */
  private mutate<T>(request$: Observable<T>, applyLocally: (result: T) => void): Observable<T> {
    const userId = this.userId()
    return request$.pipe(
      tap((result) => {
        // The user may have changed while the request was in flight
        if (this.userId() !== userId) return
        this.generation++
        this.cache.clear()
        applyLocally(result)
        if (this._loading()) {
          // A listing started before the mutation could miss it: ask again
          this.load(this.fetchRange(), true)
        }
      })
    )
  }

  private upsertLocal(event: CalendarEventModel): void {
    const range = this.fetchRange()
    const overlaps = event.startAt < range.end && event.endAt > range.start
    const others = this._events().filter((e) => e.id !== event.id)
    this._events.set(overlaps ? [...others, event].sort(compareEvents) : others)
  }

  private reset(): void {
    this.generation++
    this.epoch++
    this.eventsRequest$.next(null)
    this.pendingKey = null
    this.loadedKey = null
    this.cache.clear()
    this._calendars.set([])
    this._events.set([])
    this._loading.set(false)
    this._error.set(null)
    this._viewMode.set(this.readStoredViewMode())
    this._anchorDate.set(startOfLocalDay(new Date()))
  }

  private cacheGet(key: string): CalendarEventModel[] | undefined {
    const events = this.cache.get(key)
    if (events) {
      // Mark as most recently used
      this.cache.delete(key)
      this.cache.set(key, events)
    }
    return events
  }

  private cacheSet(key: string, events: CalendarEventModel[]): void {
    this.cache.delete(key)
    this.cache.set(key, events)
    while (this.cache.size > CALENDAR_CACHE_SIZE) {
      this.cache.delete(this.cache.keys().next().value)
    }
  }

  private readStoredViewMode(): CalendarViewMode {
    try {
      const stored = localStorage.getItem(CALENDAR_STORAGE_KEY.VIEW_MODE)
      return CALENDAR_VIEW_MODES.includes(stored) ? (stored as CalendarViewMode) : CALENDAR_DEFAULT_VIEW_MODE
    } catch {
      return CALENDAR_DEFAULT_VIEW_MODE
    }
  }
}
