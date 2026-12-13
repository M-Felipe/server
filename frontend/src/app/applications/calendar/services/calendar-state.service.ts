import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { AsyncSubject, catchError, concatMap, EMPTY, forkJoin, map, Observable, of, Subject, switchMap, take, tap } from 'rxjs'
import { StoreService } from '../../../store/store.service'
import {
  CALENDAR_CACHE_SIZE,
  CALENDAR_DEFAULT_VIEW_MODE,
  CALENDAR_MAX_LIST_RESULTS,
  CALENDAR_PERSONAL_ID,
  CALENDAR_STORAGE_KEY,
  CALENDAR_VIEW_MODE,
  CALENDAR_VIEW_MODES
} from '../calendar.constants'
import type {
  CalendarDetailsDto,
  CalendarPreference,
  CalendarPreferenceFields,
  CalendarRange,
  CalendarSource,
  CalendarSourceKey,
  CalendarViewMode,
  CreateCalendarEventPayload,
  CreateCalendarPayload,
  UpdateCalendarEventPayload,
  UpdateCalendarPayload,
  UpdateCalendarPreferencePayload
} from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { addLocalMonths, getFetchRange, getVisibleRange, startOfLocalDay } from '../utils/calendar-date.utils'
import { CalendarService } from './calendar.service'

interface EventsRequest {
  key: string
  from: string
  to: string
  calendarIds: string[]
  generation: number
  // Sent again after the calendars were reloaded: a new refusal is an error
  retry: boolean
}

// Answers of a listing naming a calendar the user may no longer read
const LOST_SOURCE_STATUSES: readonly number[] = [403, 404]

// A preference change the API has not acknowledged yet
interface PreferenceUpdate {
  payload: UpdateCalendarPreferencePayload
  // session of the user who made it
  epoch: number
  result$: AsyncSubject<CalendarPreference>
}

const compareEvents = (a: CalendarEventModel, b: CalendarEventModel): number => a.startAt.getTime() - b.startAt.getTime() || a.id - b.id

// The value of a source in the `calendarIds` of a listing
const toRequestId = (calendarId: number | null): string => (calendarId === null ? CALENDAR_PERSONAL_ID : String(calendarId))

// Keeps the fields of `current` that `changes` does not provide
const mergePreferences = (current: CalendarPreferenceFields, changes: Partial<CalendarPreferenceFields>): CalendarPreferenceFields => ({
  visibleInOverlay: changes.visibleInOverlay ?? current.visibleInOverlay,
  // null is a value here: it restores the color of the calendar
  colorOverride: changes.colorOverride === undefined ? current.colorOverride : changes.colorOverride,
  includeInConflictCheck: changes.includeInConflictCheck ?? current.includeInConflictCheck,
  notifyOnEvents: changes.notifyOnEvents ?? current.notifyOnEvents
})

const withPreferences = (source: CalendarSource, changes: Partial<CalendarPreferenceFields>): CalendarSource => ({
  ...source,
  preferences: mergePreferences(source.preferences, changes)
})

@Injectable({ providedIn: 'root' })
export class CalendarStateService {
  private readonly store = inject(StoreService)
  private readonly calendarService = inject(CalendarService)
  private readonly destroyRef = inject(DestroyRef)

  private readonly _viewMode = signal<CalendarViewMode>(this.readStoredViewMode())
  private readonly _anchorDate = signal<Date>(startOfLocalDay(new Date()))
  // Sources as stored by the API, and the preference changes still on their way (oldest first)
  private readonly _storedSources = signal<CalendarSource[]>([])
  private readonly _pendingPreferences = signal<PreferenceUpdate[]>([])
  private readonly _sourcesReady = signal(false)
  private readonly _sourcesError = signal(false)
  private readonly _events = signal<CalendarEventModel[]>([])
  private readonly _loading = signal(false)
  private readonly _error = signal<string | null>(null)

  readonly viewMode = this._viewMode.asReadonly()
  readonly anchorDate = this._anchorDate.asReadonly()
  // Personal and collaborative calendars with their preferences, pending changes included
  readonly calendars = computed<CalendarSource[]>(() => {
    const sources = this._storedSources()
    const pending = this._pendingPreferences()
    if (!pending.length) return sources
    return sources.map((source) =>
      pending.filter((update) => update.payload.sourceKey === source.id).reduce((result, update) => withPreferences(result, update.payload), source)
    )
  })
  readonly visibleSources = computed(() => this.calendars().filter((source) => source.preferences.visibleInOverlay))
  readonly selectedSourceKeys = computed<CalendarSourceKey[]>(() => this.visibleSources().map((source) => source.id))
  // At least one of the source requests failed: some calendars may be missing
  readonly sourcesError = this._sourcesError.asReadonly()
  readonly events = this._events.asReadonly()
  readonly loading = this._loading.asReadonly()
  readonly error = this._error.asReadonly()
  // The API caps a listing: when the cap is reached some events of the window are missing
  readonly truncated = computed(() => this._events().length >= CALENDAR_MAX_LIST_RESULTS)
  readonly visibleRange = computed<CalendarRange>(() => getVisibleRange(this._viewMode(), this._anchorDate()))
  readonly fetchRange = computed<CalendarRange>(() => getFetchRange(this.visibleRange()))

  // A link has no calendar at all; the id changes on logout/impersonation without any reload
  private readonly userId = computed<number | null>(() => {
    const user = this.store.user()
    return user && !user.isLink ? user.id : null
  })
  // A guest only has the collaborative calendars they are a member of
  private readonly hasPersonalCalendar = computed(() => !this.store.user()?.isGuest)

  /*
    Sources of the listing, in a stable order: `personal` first, then the collaborative ids.
    Empty when every calendar is hidden (or a guest has none): no event is requested then.
  */
  private readonly calendarIds = computed<string[]>(
    () => {
      const sources = this.calendars()
      const ids = this.visibleSources()
        .flatMap((source) => (source.scope === 'collaborative' ? [source.calendarId] : []))
        .sort((a, b) => a - b)
        .map(toRequestId)
      if (!this.hasPersonalCalendar()) return ids
      // Listed unless hidden: also when its source could not be loaded
      const personal = sources.find((source) => source.scope === 'personal')
      return personal?.preferences.visibleInOverlay === false ? ids : [CALENDAR_PERSONAL_ID, ...ids]
    },
    { equal: (a, b) => a.join() === b.join() }
  )

  // Nothing to list once the calendars are known
  readonly noSelection = computed(() => this._sourcesReady() && !this.calendarIds().length)

  // Fetched windows, most recently used last
  private readonly cache = new Map<string, CalendarEventModel[]>()
  private readonly eventsRequest$ = new Subject<EventsRequest | null>()
  private readonly preferenceUpdates$ = new Subject<PreferenceUpdate>()
  private readonly sourcesLoaded$ = new Subject<void>()
  // Incremented on every reset/mutation: a response started before is dropped
  private generation = 0
  // Incremented on reset only: a sources or preference response of the previous user is dropped
  private epoch = 0
  private lastUserId: number | null | undefined
  // Window of the events request in flight, and window the listed events belong to
  private pendingKey: string | null = null
  private loadedKey: string | null = null
  private sourcesPendingEpoch: number | null = null
  // Latest sources request: the response of an older one is dropped
  private sourcesRequest = 0
  // The calendars are reloaded after a refused listing
  private recovering = false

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

    // One at a time, so that the API ends up with the latest choice
    this.preferenceUpdates$
      .pipe(
        concatMap((update) => this.sendPreference(update)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe()

    // Clears everything when the user changes (or disappears), before any fetch for the new user
    effect(() => {
      const userId = this.userId()
      untracked(() => {
        if (this.lastUserId !== undefined && this.lastUserId !== userId) {
          this.reset()
        }
        this.lastUserId = userId
        if (userId !== null) this.loadSources()
      })
    })

    // Fetches the window whenever the view, the anchor, the selected calendars or the user changes
    effect(() => {
      const userId = this.userId()
      const range = this.fetchRange()
      this.calendarIds()
      this._sourcesReady()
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

  toggleSource(sourceKey: CalendarSourceKey, visible: boolean): Observable<CalendarPreference> {
    return this.setPreference(sourceKey, { visibleInOverlay: visible })
  }

  /*
    Applied at once, rolled back if the API refuses it. The request is sent without any subscription:
    the returned observable only tells the outcome.
  */
  setPreference(sourceKey: CalendarSourceKey, changes: Partial<CalendarPreferenceFields>): Observable<CalendarPreference> {
    if (this.userId() === null) return EMPTY
    const update: PreferenceUpdate = { payload: { ...changes, sourceKey }, epoch: this.epoch, result$: new AsyncSubject() }
    this._pendingPreferences.update((pending) => [...pending, update])
    this.preferenceUpdates$.next(update)
    return update.result$.asObservable()
  }

  /* Forces a new request for the current window; the other cached windows and the calendars may be outdated too */
  refresh(): void {
    if (this.userId() === null) return
    this.loadSources()
    this.cache.clear()
    this.load(this.fetchRange(), true)
  }

  /* `refresh`, telling once the calendars have answered */
  refreshAndWaitSources(): Observable<void> {
    return new Observable<void>((subscriber) => {
      // Listens first: the answer may come at once
      const subscription = this.sourcesLoaded$.pipe(take(1)).subscribe(subscriber)
      this.refresh()
      return subscription
    })
  }

  /* Called when the screen is entered: requests only what is neither loaded nor on its way */
  ensureLoaded(): void {
    if (this.userId() === null) return
    if (!this._sourcesReady() || this._sourcesError()) this.loadSources()
    const range = this.fetchRange()
    if (this.windowKey(range, this.calendarIds()) !== this.loadedKey) this.load(range, false)
  }

  createEvent(payload: CreateCalendarEventPayload): Observable<CalendarEventModel> {
    return this.mutate(this.calendarService.create(payload), (event) => this.upsertLocal(event))
  }

  updateEvent(id: number, payload: UpdateCalendarEventPayload): Observable<CalendarEventModel> {
    return this.mutate(this.calendarService.update(id, payload), (event) => this.upsertLocal(event))
  }

  deleteEvent(id: number, notifyMembers?: boolean): Observable<void> {
    return this.mutate(this.calendarService.delete(id, notifyMembers), () => this._events.update((events) => events.filter((e) => e.id !== id)))
  }

  getCalendar(id: number): Observable<CalendarDetailsDto> {
    return this.calendarService.getCalendar(id)
  }

  createCalendar(payload: CreateCalendarPayload): Observable<CalendarDetailsDto> {
    return this.changeCalendar(this.calendarService.createCalendar(payload))
  }

  updateCalendar(id: number, payload: UpdateCalendarPayload): Observable<CalendarDetailsDto | null> {
    return this.changeCalendar(this.calendarService.updateCalendar(id, payload))
  }

  deleteCalendar(id: number, deleteNow = false): Observable<void> {
    return this.changeCalendar(this.calendarService.deleteCalendar(id, deleteNow))
  }

  leaveCalendar(id: number): Observable<void> {
    return this.changeCalendar(this.calendarService.leaveCalendar(id))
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

  private windowKey(range: CalendarRange, calendarIds: string[]): string {
    return `${range.start.toISOString()}|${range.end.toISOString()}|${calendarIds.join(',')}`
  }

  private load(range: CalendarRange, force: boolean, retry = false): void {
    // The calendars to list are unknown (or outdated) yet: the window is fetched once they are
    if (!this._sourcesReady() || (this.recovering && !force)) return
    const calendarIds = this.calendarIds()
    const key = this.windowKey(range, calendarIds)
    // Without any calendar there is nothing to ask: the API would list the personal one
    const cached = !calendarIds.length ? [] : force ? undefined : this.cacheGet(key)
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
    this.eventsRequest$.next({ key, from: range.start.toISOString(), to: range.end.toISOString(), calendarIds, generation: this.generation, retry })
  }

  private fetchEvents(request: EventsRequest): Observable<{ request: EventsRequest; events: CalendarEventModel[] }> {
    return this.calendarService.getEvents(request.from, request.to, request.calendarIds).pipe(
      map((events) => ({ request, events })),
      catchError((e) => {
        if (request.generation === this.generation) {
          this.pendingKey = null
          this.loadedKey = null
          if (!request.retry && LOST_SOURCE_STATUSES.includes(e?.status)) {
            this.recoverSources()
          } else {
            this._events.set([])
            this._error.set(e?.error?.message ?? e?.message ?? 'Unable to load the events')
            this._loading.set(false)
          }
        }
        return EMPTY
      })
    )
  }

  /* An access was probably lost: the calendars which are gone leave the selection, then the window is listed once more */
  private recoverSources(): void {
    if (this.recovering) return
    this.recovering = true
    this.generation++
    this.cache.clear()
    this.loadSources(true)
  }

  /*
    The calendars and their preferences, in parallel. A failed request keeps what was known and does not block the events.
    `changed`: the calendars were just modified, so a request already on its way is outdated and the window is listed again.
  */
  private loadSources(changed = false): void {
    const epoch = this.epoch
    // Already on its way (a request of a previous user does not count)
    if (!changed && this.sourcesPendingEpoch === epoch) return
    this.sourcesPendingEpoch = epoch
    const sourcesRequest = ++this.sourcesRequest
    if (!this._sourcesReady()) this._loading.set(true)
    let failed = false
    const orNull = <T>(request$: Observable<T>): Observable<T | null> =>
      request$.pipe(
        catchError((e) => {
          failed = true
          console.error(e)
          return of(null)
        })
      )
    forkJoin({
      personal: this.hasPersonalCalendar() ? orNull(this.calendarService.getCalendars()) : of([]),
      collaborative: orNull(this.calendarService.getCollaborativeSources()),
      preferences: orNull(this.calendarService.getPreferences())
    }).subscribe(({ personal, collaborative, preferences }) => {
      if (epoch !== this.epoch || sourcesRequest !== this.sourcesRequest) return
      this.sourcesPendingEpoch = null
      this._storedSources.update((current) => {
        const sources: CalendarSource[] = [
          ...(personal ?? current.filter((source) => source.scope === 'personal')),
          ...(collaborative ?? current.filter((source) => source.scope === 'collaborative'))
        ]
        // A disabled calendar has no entry: the preferences sent with its source apply
        return sources.map((source) => {
          const stored = preferences?.find((preference) => preference.sourceKey === source.id)
          return stored ? withPreferences(source, stored) : source
        })
      })
      this._sourcesError.set(failed)
      this._sourcesReady.set(true)
      if (changed) {
        const retry = this.recovering
        this.recovering = false
        this.load(this.fetchRange(), false, retry)
      }
      this.sourcesLoaded$.next()
    })
  }

  /* The calendars, their rights and their events may all differ: nothing listed before the change is reused */
  private changeCalendar<T>(request$: Observable<T>): Observable<T> {
    const userId = this.userId()
    return request$.pipe(
      tap(() => {
        // The user may have changed while the request was in flight
        if (this.userId() !== userId) return
        this.generation++
        this.recovering = false
        this.cache.clear()
        this.eventsRequest$.next(null)
        this.pendingKey = null
        this.loadedKey = null
        this._loading.set(true)
        this.loadSources(true)
      })
    )
  }

  private sendPreference(update: PreferenceUpdate): Observable<CalendarPreference> {
    const { payload, epoch, result$ } = update
    const settle = () => this._pendingPreferences.update((pending) => pending.filter((p) => p !== update))
    // Made by a previous user: never sent with the session of another one
    if (epoch !== this.epoch) {
      result$.complete()
      return EMPTY
    }
    return this.calendarService.updatePreference(payload).pipe(
      tap((preference) => {
        if (epoch === this.epoch) {
          this._storedSources.update((sources) =>
            sources.map((source) => (source.id === preference.sourceKey ? withPreferences(source, preference) : source))
          )
          settle()
        }
        result$.next(preference)
        result$.complete()
      }),
      catchError((e) => {
        // Dropping the pending change restores the stored value
        if (epoch === this.epoch) settle()
        console.error(e)
        result$.error(e)
        return EMPTY
      })
    )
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
    // The event of a hidden calendar is not part of the listing
    const listed = event.startAt < range.end && event.endAt > range.start && this.calendarIds().includes(toRequestId(event.calendarId))
    const others = this._events().filter((e) => e.id !== event.id)
    this._events.set(listed ? [...others, event].sort(compareEvents) : others)
  }

  private reset(): void {
    this.generation++
    this.epoch++
    this.recovering = false
    this.eventsRequest$.next(null)
    this.pendingKey = null
    this.loadedKey = null
    this.cache.clear()
    this._storedSources.set([])
    this._pendingPreferences.set([])
    this._sourcesReady.set(false)
    this._sourcesError.set(false)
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
