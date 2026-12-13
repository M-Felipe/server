import { HttpErrorResponse } from '@angular/common/http'
import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap, ParamMap, Router } from '@angular/router'
import { provideL10nTranslation } from 'angular-l10n'
import { BehaviorSubject, of, throwError } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LayoutService } from '../../../layout/layout.service'
import { NavbarSearchService } from '../../../layout/navbar/services/navbar-search.service'
import { UserService } from '../../users/user.service'
import { CALENDAR_ICON, CALENDAR_PATH, CALENDAR_TITLE, CALENDAR_VIEW_MODE } from '../calendar.constants'
import type { CalendarSource, CalendarViewMode } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { CalendarService } from '../services/calendar.service'
import { CalendarStateService } from '../services/calendar-state.service'
import { makeCollaborativeSource, makeEvent, makePersonalSource, makePreferences, withTimeZone } from '../testing/calendar-test.utils'
import { CalendarComponent } from './calendar.component'
import { CalendarDayEventsDialogComponent } from './dialogs/calendar-day-events-dialog.component'
import { CalendarEventDeleteDialogComponent } from './dialogs/calendar-event-delete-dialog.component'
import { CalendarEventDialogComponent } from './dialogs/calendar-event-dialog.component'

const l10nProviders = () =>
  provideL10nTranslation({
    format: 'language',
    providers: [],
    cache: false,
    keySeparator: '|',
    defaultLocale: { language: 'en' },
    schema: [{ locale: { language: 'en' } }]
  })

function createMockState() {
  const viewMode = signal<CalendarViewMode>(CALENDAR_VIEW_MODE.MONTH)
  const anchorDate = signal(new Date(2026, 2, 10))
  const calendars = signal<CalendarSource[]>([makePersonalSource({ canCreate: true, isManager: true })])
  const events = signal<CalendarEventModel[]>([])
  const loading = signal(false)
  const error = signal<string | null>(null)
  const truncated = signal(false)

  return {
    viewMode,
    anchorDate,
    calendars,
    events,
    loading,
    error,
    truncated,
    noSelection: signal(false),
    sourcesError: signal(false),
    setPreference: vi.fn(),
    setView: vi.fn((mode: CalendarViewMode) => viewMode.set(mode)),
    today: vi.fn(),
    previous: vi.fn(),
    next: vi.fn(),
    refresh: vi.fn(),
    ensureLoaded: vi.fn(),
    refreshAndWaitSources: vi.fn(() => of(undefined)),
    setAnchor: vi.fn(),
    toggleSource: vi.fn(() => of(undefined))
  }
}

describe('CalendarComponent & views', () => {
  let state: ReturnType<typeof createMockState>
  let viewFilter: ReturnType<typeof signal<string>>
  let queryParams: BehaviorSubject<ParamMap>
  let router: { navigate: ReturnType<typeof vi.fn> }
  let api: { getEvent: ReturnType<typeof vi.fn> }
  let layout: {
    resizeEvent: BehaviorSubject<void | null>
    setBreadcrumbIcon: ReturnType<typeof vi.fn>
    setBreadcrumbNav: ReturnType<typeof vi.fn>
    openDialog: ReturnType<typeof vi.fn>
    closeDialog: ReturnType<typeof vi.fn>
    openUrl: ReturnType<typeof vi.fn>
    sendNotification: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    state = createMockState()
    viewFilter = signal('')
    queryParams = new BehaviorSubject(convertToParamMap({}))
    router = { navigate: vi.fn(() => Promise.resolve(true)) }
    api = { getEvent: vi.fn() }
    layout = {
      resizeEvent: new BehaviorSubject<void | null>(null),
      setBreadcrumbIcon: vi.fn(),
      setBreadcrumbNav: vi.fn(),
      openDialog: vi.fn(),
      closeDialog: vi.fn(),
      openUrl: vi.fn(),
      sendNotification: vi.fn()
    }
  })

  function setupCalendar(): ComponentFixture<CalendarComponent> {
    TestBed.configureTestingModule({
      providers: [
        { provide: UserService, useValue: { userHavePermission: () => false } },
        l10nProviders(),
        { provide: CalendarStateService, useValue: state },
        { provide: CalendarService, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParamMap: queryParams } },
        { provide: Router, useValue: router },
        { provide: LayoutService, useValue: layout },
        { provide: NavbarSearchService, useValue: { viewFilter } }
      ]
    })
    const fixture = TestBed.createComponent(CalendarComponent)
    fixture.detectChanges()
    return fixture
  }

  describe('deep link', () => {
    const CLEARED = [[], expect.objectContaining({ queryParams: { calendarId: null, eventId: null, date: null }, replaceUrl: true })] as const
    const follow = (params: Record<string, string>) => queryParams.next(convertToParamMap(params))
    const teamEvent = (overrides: Parameters<typeof makeEvent>[0] = {}) =>
      makeEvent({
        id: 12,
        calendarId: 3,
        scope: 'collaborative',
        startAt: new Date(2026, 4, 20, 9, 0).toISOString(),
        endAt: new Date(2026, 4, 20, 10, 0).toISOString(),
        ...overrides
      })
    const hiddenTeam = () => makeCollaborativeSource(3, { preferences: makePreferences({ visibleInOverlay: false }) })

    it('should leave a url without parameters alone', () => {
      setupCalendar()
      expect(state.refreshAndWaitSources).not.toHaveBeenCalled()
      expect(router.navigate).not.toHaveBeenCalled()
    })

    it('should show the day and the hidden calendar of a link, then clear it', () => {
      state.calendars.set([makePersonalSource(), hiddenTeam()])
      follow({ calendarId: '3', date: '2026-05-20' })
      setupCalendar()
      expect(state.setAnchor).toHaveBeenCalledWith(new Date(2026, 4, 20))
      expect(state.toggleSource).toHaveBeenCalledWith('cal:3', true)
      expect(api.getEvent).not.toHaveBeenCalled()
      expect(layout.openDialog).not.toHaveBeenCalled()
      expect(router.navigate).toHaveBeenCalledWith(...CLEARED)
    })

    it('should not write the preference of a calendar already displayed', () => {
      state.calendars.set([makePersonalSource(), makeCollaborativeSource(3)])
      follow({ calendarId: '3' })
      setupCalendar()
      expect(state.toggleSource).not.toHaveBeenCalled()
    })

    it('should not try to show a disabled calendar', () => {
      state.calendars.set([makeCollaborativeSource(3, { enabled: false, preferences: makePreferences({ visibleInOverlay: false }) })])
      follow({ calendarId: '3' })
      setupCalendar()
      expect(state.toggleSource).not.toHaveBeenCalled()
      expect(router.navigate).toHaveBeenCalledWith(...CLEARED)
    })

    it('should open the linked event in edition on its own day', () => {
      state.calendars.set([makePersonalSource(), hiddenTeam()])
      const event = teamEvent()
      api.getEvent.mockReturnValue(of(event))
      // the date of the link is the one of the time zone of the calendar: the start of the event wins
      follow({ calendarId: '3', eventId: '12', date: '2026-05-21' })
      setupCalendar()
      expect(api.getEvent).toHaveBeenCalledWith(12)
      expect(state.setAnchor).toHaveBeenLastCalledWith(event.startAt)
      expect(state.toggleSource).toHaveBeenCalledWith('cal:3', true)
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', { initialState: { event } })
      expect(router.navigate).toHaveBeenCalledWith(...CLEARED)
    })

    it('should anchor an all-day event on its civil day', () => {
      api.getEvent.mockReturnValue(of(teamEvent({ allDay: true, startAt: '2026-05-20T00:00:00.000Z', endAt: '2026-05-21T00:00:00.000Z' })))
      follow({ eventId: '12' })
      withTimeZone('America/Sao_Paulo', () => {
        setupCalendar()
        expect(state.setAnchor).toHaveBeenLastCalledWith(new Date(2026, 4, 20))
      })
    })

    it('should show an event the user cannot edit in the read only day dialog', () => {
      const event = teamEvent({ canEdit: false, canDelete: false })
      api.getEvent.mockReturnValue(of(event))
      follow({ eventId: '12' })
      setupCalendar()
      expect(layout.openDialog).toHaveBeenCalledTimes(1)
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarDayEventsDialogComponent, 'md', {
        initialState: { day: '2026-05-20', events: [event] }
      })
      expect(state.setAnchor).toHaveBeenCalled()
    })

    it.each([
      [404, 'calendar_event_not_found'],
      [500, 'calendar_error_load']
    ])('should report a %s on the event and still show the calendar', (status, message) => {
      state.calendars.set([makePersonalSource(), hiddenTeam()])
      api.getEvent.mockReturnValue(throwError(() => new HttpErrorResponse({ status })))
      follow({ calendarId: '3', eventId: '12', date: '2026-05-20' })
      setupCalendar()
      expect(layout.sendNotification).toHaveBeenCalledWith('error', CALENDAR_TITLE, message)
      expect(state.toggleSource).toHaveBeenCalledWith('cal:3', true)
      expect(layout.openDialog).not.toHaveBeenCalled()
      expect(router.navigate).toHaveBeenCalledWith(...CLEARED)
    })

    it('should only clear invalid values', () => {
      follow({ calendarId: 'abc', eventId: '-1', date: '2026-02-30' })
      setupCalendar()
      expect(state.setAnchor).not.toHaveBeenCalled()
      expect(api.getEvent).not.toHaveBeenCalled()
      expect(router.navigate).toHaveBeenCalledWith(...CLEARED)
    })

    it('should follow a link received while the screen is displayed', () => {
      api.getEvent.mockReturnValue(of(teamEvent()))
      setupCalendar()
      follow({ eventId: '12' })
      expect(layout.openDialog).toHaveBeenCalledTimes(1)
    })
  })

  describe('shell and toolbar', () => {
    it('should configure the breadcrumb and wire toolbar navigation and view switch', () => {
      const fixture = setupCalendar()
      expect(layout.setBreadcrumbIcon).toHaveBeenCalledWith(CALENDAR_ICON)
      expect(layout.setBreadcrumbNav).toHaveBeenCalledWith({
        url: `/${CALENDAR_PATH.BASE}/${CALENDAR_TITLE}`,
        translating: true,
        sameLink: true
      })

      const host = fixture.nativeElement as HTMLElement
      const viewButtons = host.querySelectorAll<HTMLButtonElement>('.view-switch__option')
      expect(viewButtons.length).toBe(3)
      const [monthBtn, weekBtn, listBtn] = viewButtons
      expect(monthBtn.getAttribute('aria-pressed')).toBe('true')
      expect(weekBtn.getAttribute('aria-pressed')).toBe('false')
      expect(listBtn.getAttribute('aria-pressed')).toBe('false')

      weekBtn.click()
      fixture.detectChanges()
      expect(state.setView).toHaveBeenCalledWith(CALENDAR_VIEW_MODE.WEEK)
      expect(weekBtn.getAttribute('aria-pressed')).toBe('true')
      expect(host.querySelector('.calendar-toolbar__period')?.textContent).toContain('8')
      expect(host.querySelector('.calendar-toolbar__period')?.textContent).toContain('14')

      const navButtons = host.querySelectorAll<HTMLButtonElement>('.calendar-toolbar__nav button')
      expect(navButtons[0].getAttribute('aria-label')).toBe('calendar_previous_week')
      expect(navButtons[1].getAttribute('aria-label')).toBe('calendar_next_week')

      listBtn.click()
      fixture.detectChanges()
      expect(state.setView).toHaveBeenCalledWith(CALENDAR_VIEW_MODE.LIST)
      expect(listBtn.getAttribute('aria-pressed')).toBe('true')

      host.querySelector<HTMLButtonElement>('.calendar-toolbar__today')?.click()
      expect(state.today).toHaveBeenCalledTimes(1)

      navButtons[0].click()
      navButtons[1].click()
      expect(state.previous).toHaveBeenCalledTimes(1)
      expect(state.next).toHaveBeenCalledTimes(1)
    })

    it('should wait for canCreate before enabling creation', () => {
      state.calendars.set([])
      const fixture = setupCalendar()
      const host = fixture.nativeElement as HTMLElement
      const newBtn = host.querySelector<HTMLButtonElement>('.calendar-toolbar > button')!
      expect(newBtn.disabled).toBe(true)

      host.querySelector<HTMLElement>('[data-day-key="2026-03-10"]')?.click()
      expect(layout.openDialog).not.toHaveBeenCalled()

      state.calendars.set([makePersonalSource({ canCreate: true, isManager: true })])
      fixture.detectChanges()
      expect(newBtn.disabled).toBe(false)
      newBtn.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { day: '2026-03-01', event: null }
      })
    })

    it('should allow creating as soon as any calendar is writable, the hidden ones included', () => {
      state.calendars.set([
        makePersonalSource({ canCreate: false }),
        makeCollaborativeSource(3, { preferences: makePreferences({ visibleInOverlay: false }) })
      ])
      const host = setupCalendar().nativeElement as HTMLElement
      expect(host.querySelector<HTMLButtonElement>('.calendar-toolbar > button')!.disabled).toBe(false)
      host.querySelector<HTMLElement>('[data-day-key="2026-03-10"]')!.click()
      // the dialog picks the default calendar itself
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { day: '2026-03-10', event: null }
      })
    })

    it('should offer no creation at all when every calendar is read only', () => {
      state.calendars.set([makePersonalSource({ canCreate: false }), makeCollaborativeSource(3, { canCreate: false })])
      state.events.set(
        Array.from({ length: 4 }, (_, i) => makeEvent({ id: i + 1, startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z' }))
      )
      const host = setupCalendar().nativeElement as HTMLElement
      expect(host.querySelector<HTMLButtonElement>('.calendar-toolbar > button')!.disabled).toBe(true)
      host.querySelector<HTMLElement>('[data-day-key="2026-03-11"]')!.click()
      expect(layout.openDialog).not.toHaveBeenCalled()

      // the "+N" dialog follows the same rule
      host.querySelector<HTMLButtonElement>('.calendar-cell__more')!.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarDayEventsDialogComponent, 'md', {
        initialState: { day: '2026-03-10', canCreate: false }
      })
    })

    it.each([
      ['today while the current month is displayed', new Date(2026, 2, 1), null],
      ['the 1st of another displayed month', new Date(2026, 4, 20), '2026-05-01'],
      ['the 1st of the same month of another year', new Date(2027, 2, 10), '2027-03-01']
    ])('should preset a new event on %s', (_case, anchor, day) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 2, 17, 12, 0))
      try {
        state.anchorDate.set(anchor)
        const fixture = setupCalendar()
        fixture.nativeElement.querySelector('.calendar-toolbar > button').click()
        expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
          initialState: { day, event: null }
        })
      } finally {
        vi.useRealTimers()
      }
    })

    it('should ask the state to load what is missing when the screen is entered', () => {
      setupCalendar()
      expect(state.ensureLoaded).toHaveBeenCalledTimes(1)
    })

    it('should not claim that the month is empty while its events are loading', () => {
      state.viewMode.set(CALENDAR_VIEW_MODE.LIST)
      // events of the previously displayed month are still listed by the state
      state.events.set([makeEvent({ startAt: '2026-01-10T12:00:00.000Z', endAt: '2026-01-10T13:00:00.000Z' })])
      state.loading.set(true)
      const fixture = setupCalendar()
      const host = fixture.nativeElement as HTMLElement
      expect(host.querySelector('.calendar-empty')).toBeNull()
      expect(host.querySelector('.calendar-loading[role="status"]')).not.toBeNull()

      state.loading.set(false)
      fixture.detectChanges()
      expect(host.querySelector('.calendar-loading')).toBeNull()
      expect(host.querySelector('.calendar-empty')).not.toBeNull()
    })

    it('should render loading and error states with retry action', () => {
      state.loading.set(true)
      const fixture = setupCalendar()
      const host = fixture.nativeElement as HTMLElement
      expect(host.querySelector('.calendar-loading')).not.toBeNull()

      state.loading.set(false)
      state.error.set('Network failure')
      fixture.detectChanges()

      const banner = host.querySelector('.calendar-banner--error')!
      expect(banner.textContent).toContain('Network failure')
      banner.querySelector<HTMLButtonElement>('button')?.click()
      expect(state.refresh).toHaveBeenCalledTimes(1)
    })
  })

  describe('month view (7x6 Sunday grid)', () => {
    it('should render 42 cells starting on Sunday and position UTC all-day events without timezone shift', () => {
      withTimeZone('America/Sao_Paulo', () => {
        // March 2026 starts on Sunday (2026-03-01); April 2026 starts on Wednesday (grid starts Sunday 2026-03-29)
        state.anchorDate.set(new Date(2026, 3, 15))
        state.events.set([
          makeEvent({
            id: 10,
            title: 'Holiday UTC',
            allDay: true,
            startAt: '2026-04-10T00:00:00.000Z',
            endAt: '2026-04-11T00:00:00.000Z'
          })
        ])
        const fixture = setupCalendar()
        const host = fixture.nativeElement as HTMLElement
        const cells = host.querySelectorAll<HTMLElement>('[role="gridcell"]')
        expect(cells.length).toBe(42)
        expect(cells[0].getAttribute('data-day-key')).toBe('2026-03-29')
        expect(cells[0].classList.contains('calendar-cell--outside')).toBe(true)

        const targetCell = host.querySelector<HTMLElement>('[data-day-key="2026-04-10"]')!
        const previousCell = host.querySelector<HTMLElement>('[data-day-key="2026-04-09"]')!
        expect(targetCell.textContent).toContain('Holiday UTC')
        expect(previousCell.textContent).not.toContain('Holiday UTC')
      })
    })

    it('should cap visible chips at 3 on desktop, show +N button, and open day dialog or event edit', () => {
      state.events.set([
        makeEvent({ id: 1, title: 'Event 1', startAt: '2026-03-10T09:00:00.000Z', endAt: '2026-03-10T10:00:00.000Z' }),
        makeEvent({ id: 2, title: 'Event 2', startAt: '2026-03-10T10:00:00.000Z', endAt: '2026-03-10T11:00:00.000Z' }),
        makeEvent({ id: 3, title: 'Event 3', startAt: '2026-03-10T11:00:00.000Z', endAt: '2026-03-10T12:00:00.000Z' }),
        makeEvent({ id: 4, title: 'Event 4', startAt: '2026-03-10T13:00:00.000Z', endAt: '2026-03-10T14:00:00.000Z' }),
        makeEvent({ id: 5, title: 'Event 5', startAt: '2026-03-10T15:00:00.000Z', endAt: '2026-03-10T16:00:00.000Z' })
      ])
      const fixture = setupCalendar()
      const cell = fixture.nativeElement.querySelector('[data-day-key="2026-03-10"]') as HTMLElement
      const chips = cell.querySelectorAll<HTMLButtonElement>('.calendar-chip')
      expect(chips.length).toBe(3)

      const moreBtn = cell.querySelector<HTMLButtonElement>('.calendar-cell__more')!
      expect(moreBtn).not.toBeNull()
      moreBtn.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarDayEventsDialogComponent, 'md', {
        initialState: { day: '2026-03-10', canCreate: true }
      })

      layout.openDialog.mockClear()
      chips[0].click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { event: state.events()[0] }
      })

      layout.openDialog.mockClear()
      cell.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { day: '2026-03-10', event: null }
      })
    })
  })

  describe('hidden events button', () => {
    it.each([
      [4, 'calendar_one_more_event_aria'],
      [5, 'calendar_more_events_aria']
    ])('should announce %i events in a day with the %s key', (total, key) => {
      state.events.set(
        Array.from({ length: total }, (_, i) => makeEvent({ id: i + 1, startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z' }))
      )
      const fixture = setupCalendar()
      const moreBtn = fixture.nativeElement.querySelector('[data-day-key="2026-03-10"] .calendar-cell__more') as HTMLElement
      expect(moreBtn.getAttribute('aria-label')).toBe(key)
    })

    it.each([
      [1, 'calendar_one_event_aria'],
      [2, 'calendar_events_aria']
    ])('should include the %i event(s) of a day in the cell label (%s)', (total, key) => {
      state.events.set(
        Array.from({ length: total }, (_, i) => makeEvent({ id: i + 1, startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z' }))
      )
      const host = setupCalendar().nativeElement as HTMLElement
      expect(host.querySelector('[data-day-key="2026-03-10"]').getAttribute('aria-label')).toBe(key)
      expect(host.querySelector('[data-day-key="2026-03-11"]').getAttribute('aria-label')).toContain('2026')
    })
  })

  describe('list view', () => {
    it('should group events by covered days of the month, open meeting links without triggering edit, and respect permissions', () => {
      state.viewMode.set(CALENDAR_VIEW_MODE.LIST)
      const editable = makeEvent({
        id: 21,
        title: 'Design Review',
        location: 'Room B',
        meetingUrl: 'https://meet.example.com/sync',
        startAt: '2026-03-10T14:00:00.000Z',
        endAt: '2026-03-10T15:00:00.000Z',
        canEdit: true,
        canDelete: true
      })
      const readOnlyMultiDay = makeEvent({
        id: 22,
        title: 'Summit',
        allDay: true,
        startAt: '2026-02-28T00:00:00.000Z',
        endAt: '2026-03-03T00:00:00.000Z',
        canEdit: false,
        canDelete: false
      })
      state.events.set([editable, readOnlyMultiDay])

      const fixture = setupCalendar()
      const host = fixture.nativeElement as HTMLElement
      const daySections = host.querySelectorAll('.calendar-list__day')
      // Covered days in March: 2026-03-01, 2026-03-02 (from Summit) and 2026-03-10 (Design Review)
      expect(daySections.length).toBe(3)

      // Read-only card hides edit/delete actions and only shows the event on click
      const readOnlyCard = daySections[0].querySelector<HTMLElement>('.calendar-event-card')!
      expect(readOnlyCard.querySelectorAll('.calendar-event-card__actions button').length).toBe(0)
      readOnlyCard.click()
      expect(layout.openDialog).toHaveBeenCalledTimes(1)
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarDayEventsDialogComponent, 'md', {
        initialState: { day: '2026-02-28', events: [readOnlyMultiDay] }
      })
      layout.openDialog.mockClear()

      // Meeting link calls openUrl and stops propagation so edit dialog is not opened
      const editableCard = daySections[2].querySelector<HTMLElement>('.calendar-event-card')!
      editableCard.querySelector<HTMLButtonElement>('.calendar-meeting-link')!.click()
      expect(layout.openUrl).toHaveBeenCalledWith('https://meet.example.com/sync')
      expect(layout.openDialog).not.toHaveBeenCalled()

      // Delete button opens delete dialog
      const actionButtons = editableCard.querySelectorAll<HTMLButtonElement>('.calendar-event-card__actions button')
      expect(actionButtons.length).toBe(2)
      expect([...actionButtons].map((button) => button.getAttribute('aria-label'))).toEqual([
        'calendar_edit_event: Design Review',
        'calendar_delete_event: Design Review'
      ])
      actionButtons[1].click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDeleteDialogComponent, 'sm', {
        initialState: { event: editable }
      })
    })

    it('should show empty state and hide CTA when canCreate is false', () => {
      state.viewMode.set(CALENDAR_VIEW_MODE.LIST)
      state.events.set([])
      const fixture = setupCalendar()
      const host = fixture.nativeElement as HTMLElement
      expect(host.querySelector('.calendar-empty button')).not.toBeNull()

      state.calendars.set([makePersonalSource({ canCreate: false, isManager: false })])
      fixture.detectChanges()
      expect(host.querySelector('.calendar-empty button')).toBeNull()
    })
  })

  describe('week view (7-day Sunday grid with all-day row, hourly lanes and slot creation)', () => {
    it('should render 7 columns starting on Sunday, highlight today, and format the week title', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 11, 9, 15, 12))
      try {
        state.viewMode.set(CALENDAR_VIEW_MODE.WEEK)
        state.anchorDate.set(new Date(2026, 11, 9))
        const fixture = setupCalendar()
        const host = fixture.nativeElement as HTMLElement

        const headers = host.querySelectorAll<HTMLElement>('[data-week-header]')
        expect(headers.length).toBe(7)
        expect([...headers].map((el) => el.getAttribute('data-week-header'))).toEqual([
          '2026-12-06',
          '2026-12-07',
          '2026-12-08',
          '2026-12-09',
          '2026-12-10',
          '2026-12-11',
          '2026-12-12'
        ])
        expect(host.querySelector('[data-week-header="2026-12-09"]')?.getAttribute('aria-current')).toBe('date')
        expect(host.querySelector('[data-week-header="2026-12-06"]')?.getAttribute('aria-current')).toBeNull()
        expect(host.querySelector('[data-day-overlay="2026-12-09"] .calendar-week__now-line')).not.toBeNull()
        expect(host.querySelectorAll('.calendar-week__hour-row').length).toBe(24)

        // l10n is not initialized here: `Intl` falls back to the machine locale, so the month name is derived from it
        const month = new Intl.DateTimeFormat(undefined, { month: 'long' }).format(new Date(2026, 11, 9))
        const period = host.querySelector('.calendar-toolbar__period')?.textContent ?? ''
        expect(period.toLocaleLowerCase()).toContain(month.toLocaleLowerCase())
        expect(period).toMatch(/\b6\b/)
        expect(period).toMatch(/\b12\b/)
        expect(period).toContain('2026')

        // Inside the current week (15:12), initial scroll targets the current hour (15 * 48 = 720)
        const scroller = host.querySelector<HTMLElement>('.calendar-week__scroller')!
        expect(scroller.scrollTop).toBe(15 * 48)

        // Navigating to another week scrolls to ~07:00 (7 * 48 = 336)
        state.anchorDate.set(new Date(2026, 11, 20))
        fixture.detectChanges()
        expect(scroller.scrollTop).toBe(7 * 48)
      } finally {
        vi.useRealTimers()
      }
    })

    it('should position a 09:00-10:30 timed event proportionally and clip multi-day timed events per day', () => {
      withTimeZone('America/Sao_Paulo', () => {
        state.viewMode.set(CALENDAR_VIEW_MODE.WEEK)
        state.anchorDate.set(new Date(2026, 11, 9))
        const morning = makeEvent({
          id: 101,
          title: 'Architecture Sync',
          startAt: new Date(2026, 11, 9, 9, 0).toISOString(),
          endAt: new Date(2026, 11, 9, 10, 30).toISOString()
        })
        const overnight = makeEvent({
          id: 102,
          title: 'Deploy Window',
          startAt: new Date(2026, 11, 9, 22, 0).toISOString(),
          endAt: new Date(2026, 11, 10, 2, 0).toISOString()
        })
        state.events.set([morning, overnight])

        const fixture = setupCalendar()
        const host = fixture.nativeElement as HTMLElement

        const wedOverlay = host.querySelector<HTMLElement>('[data-day-overlay="2026-12-09"]')!
        const morningEl = wedOverlay.querySelector<HTMLButtonElement>('[data-event-id="101"]')!
        // 09:00 = 540 / 1440 = 37.5%; 90min = 90 / 1440 = 6.25%
        expect(parseFloat(morningEl.style.top)).toBeCloseTo(37.5, 4)
        expect(parseFloat(morningEl.style.height)).toBeCloseTo(6.25, 4)
        expect(parseFloat(morningEl.style.width)).toBeCloseTo(100, 4)
        expect(morningEl.textContent).toContain('Architecture Sync')

        // Overnight clipped on Wednesday (22:00 -> 24:00: top 91.6667%, height 8.3333%) and Thursday (00:00 -> 02:00: top 0%, height 8.3333%)
        const wedOvernight = wedOverlay.querySelector<HTMLButtonElement>('[data-event-id="102"]')!
        const thuOvernight = host.querySelector<HTMLButtonElement>('[data-day-overlay="2026-12-10"] [data-event-id="102"]')!
        expect(parseFloat(wedOvernight.style.top)).toBeCloseTo((22 / 24) * 100, 3)
        expect(parseFloat(wedOvernight.style.height)).toBeCloseTo((2 / 24) * 100, 3)
        expect(parseFloat(thuOvernight.style.top)).toBeCloseTo(0, 4)
        expect(parseFloat(thuOvernight.style.height)).toBeCloseTo((2 / 24) * 100, 3)

        morningEl.click()
        expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
          initialState: { event: morning }
        })
      })
    })

    it('should place overlapping timed events into side-by-side lanes and render all-day events in the top banner with +N overflow', () => {
      withTimeZone('America/Sao_Paulo', () => {
        state.viewMode.set(CALENDAR_VIEW_MODE.WEEK)
        state.anchorDate.set(new Date(2026, 11, 9))
        state.events.set([
          makeEvent({
            id: 201,
            title: 'Overlap A',
            startAt: new Date(2026, 11, 9, 9, 0).toISOString(),
            endAt: new Date(2026, 11, 9, 10, 30).toISOString()
          }),
          makeEvent({
            id: 202,
            title: 'Overlap B',
            startAt: new Date(2026, 11, 9, 9, 30).toISOString(),
            endAt: new Date(2026, 11, 9, 11, 0).toISOString()
          }),
          makeEvent({ id: 301, title: 'AllDay 1', allDay: true, startAt: '2026-12-09T00:00:00.000Z', endAt: '2026-12-11T00:00:00.000Z' }),
          makeEvent({ id: 302, title: 'AllDay 2', allDay: true, startAt: '2026-12-09T00:00:00.000Z', endAt: '2026-12-10T00:00:00.000Z' }),
          makeEvent({ id: 303, title: 'AllDay 3', allDay: true, startAt: '2026-12-09T00:00:00.000Z', endAt: '2026-12-10T00:00:00.000Z' }),
          makeEvent({ id: 304, title: 'AllDay 4', allDay: true, startAt: '2026-12-09T00:00:00.000Z', endAt: '2026-12-10T00:00:00.000Z' })
        ])

        const fixture = setupCalendar()
        const host = fixture.nativeElement as HTMLElement

        const wedOverlay = host.querySelector<HTMLElement>('[data-day-overlay="2026-12-09"]')!
        const laneA = wedOverlay.querySelector<HTMLButtonElement>('[data-event-id="201"]')!
        const laneB = wedOverlay.querySelector<HTMLButtonElement>('[data-event-id="202"]')!
        expect(parseFloat(laneA.style.left)).toBeCloseTo(0, 4)
        expect(parseFloat(laneA.style.width)).toBeCloseTo(50, 4)
        expect(parseFloat(laneB.style.left)).toBeCloseTo(50, 4)
        expect(parseFloat(laneB.style.width)).toBeCloseTo(50, 4)
        // All-day events must not appear in the hourly overlay
        expect(wedOverlay.querySelector('[data-event-id="301"]')).toBeNull()

        const wedAllDay = host.querySelector<HTMLElement>('[data-allday-key="2026-12-09"]')!
        const thuAllDay = host.querySelector<HTMLElement>('[data-allday-key="2026-12-10"]')!
        expect(wedAllDay.querySelectorAll('.calendar-chip--all-day').length).toBe(3)
        expect(thuAllDay.textContent).toContain('AllDay 1')

        const moreBtn = wedAllDay.querySelector<HTMLButtonElement>('.calendar-cell__more')!
        expect(moreBtn).not.toBeNull()
        moreBtn.click()
        expect(layout.openDialog).toHaveBeenCalledWith(CalendarDayEventsDialogComponent, 'md', {
          initialState: { day: '2026-12-09', canCreate: true }
        })
      })
    })

    it('should open event creation prefilled with day and hour when clicking or pressing Enter on an empty slot', () => {
      state.viewMode.set(CALENDAR_VIEW_MODE.WEEK)
      state.anchorDate.set(new Date(2026, 11, 9))
      const fixture = setupCalendar()
      const host = fixture.nativeElement as HTMLElement

      const slot = host.querySelector<HTMLElement>('[data-slot-day="2026-12-09"][data-slot-time="14:00"]')!
      slot.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { day: '2026-12-09', time: '14:00', event: null }
      })

      layout.openDialog.mockClear()
      const morningSlot = host.querySelector<HTMLElement>('[data-slot-day="2026-12-10"][data-slot-time="09:00"]')!
      morningSlot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { day: '2026-12-10', time: '09:00', event: null }
      })

      // The all-day row presets an all-day event
      layout.openDialog.mockClear()
      host.querySelector<HTMLElement>('[data-allday-key="2026-12-11"]')!.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { day: '2026-12-11', allDay: true, event: null }
      })

      // Respects read-only permission
      layout.openDialog.mockClear()
      state.calendars.set([makePersonalSource({ canCreate: false, isManager: false })])
      fixture.detectChanges()
      slot.click()
      expect(layout.openDialog).not.toHaveBeenCalled()
    })
  })

  describe('read only event in the views', () => {
    it.each([
      [CALENDAR_VIEW_MODE.MONTH, '.calendar-chip'],
      [CALENDAR_VIEW_MODE.WEEK, '.calendar-week-event'],
      [CALENDAR_VIEW_MODE.LIST, '.calendar-event-card']
    ])('should open the read only dialog from the %s view', (mode, selector) => {
      const event = makeEvent({ id: 7, canEdit: false, canDelete: false })
      state.viewMode.set(mode)
      state.anchorDate.set(new Date(2026, 2, 10))
      state.events.set([event])
      const host = setupCalendar().nativeElement as HTMLElement

      host.querySelector<HTMLElement>(selector)!.click()

      expect(layout.openDialog).toHaveBeenCalledTimes(1)
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarDayEventsDialogComponent, 'md', {
        initialState: { day: '2026-03-10', events: [event] }
      })
    })
  })

  describe('CalendarDayEventsDialogComponent', () => {
    it.each([
      [false, 'Bring the report'],
      [true, undefined]
    ])('should show the description of an event which cannot be edited only (canEdit: %s)', (canEdit, expected) => {
      TestBed.configureTestingModule({
        providers: [
          l10nProviders(),
          { provide: CalendarStateService, useValue: state },
          { provide: LayoutService, useValue: layout },
          { provide: NavbarSearchService, useValue: { viewFilter } }
        ]
      })
      const fixture = TestBed.createComponent(CalendarDayEventsDialogComponent)
      fixture.componentInstance.day = '2026-03-10'
      fixture.componentInstance.events = [makeEvent({ description: 'Bring the report', canEdit })]
      fixture.detectChanges()
      const description = (fixture.nativeElement as HTMLElement).querySelector('.calendar-day-dialog__description')
      expect(description?.textContent?.trim()).toBe(expected)
    })

    function setupDayDialog(): ComponentFixture<CalendarDayEventsDialogComponent> {
      TestBed.configureTestingModule({
        providers: [
          l10nProviders(),
          { provide: CalendarStateService, useValue: state },
          { provide: LayoutService, useValue: layout },
          { provide: NavbarSearchService, useValue: { viewFilter } }
        ]
      })
      const fixture = TestBed.createComponent(CalendarDayEventsDialogComponent)
      fixture.componentInstance.day = '2026-03-10'
      fixture.componentInstance.canCreate = true
      fixture.detectChanges()
      return fixture
    }

    it('should apply the navbar filter like the month grid and the list', () => {
      state.events.set([
        makeEvent({ id: 41, title: 'Standup', startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z' }),
        makeEvent({ id: 42, title: 'Retro', startAt: '2026-03-10T14:00:00.000Z', endAt: '2026-03-10T15:00:00.000Z' })
      ])
      viewFilter.set('retro')
      const fixture = setupDayDialog()
      const host = fixture.nativeElement as HTMLElement
      const titles = () => [...host.querySelectorAll('.calendar-day-dialog__event-title')].map((el) => el.textContent.trim())
      expect(titles()).toEqual(['Retro'])

      viewFilter.set('nothing matches')
      fixture.detectChanges()
      expect(titles()).toEqual([])
      expect(host.querySelector('.calendar-day-dialog__empty').textContent).toContain('calendar_empty_filter')

      viewFilter.set('')
      fixture.detectChanges()
      expect(titles()).toEqual(['Standup', 'Retro'])
    })

    it('should list all events for the day and trigger edit and create dialogs', () => {
      const ev1 = makeEvent({ id: 31, title: 'Standup', allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-11T00:00:00.000Z' })
      const ev2 = makeEvent({ id: 32, title: '1:1', startAt: '2026-03-10T14:00:00.000Z', endAt: '2026-03-10T14:30:00.000Z' })
      state.events.set([ev1, ev2])

      const fixture = setupDayDialog()

      const items = fixture.nativeElement.querySelectorAll('.calendar-day-dialog__item') as NodeListOf<HTMLElement>
      expect(items.length).toBe(2)
      items[0].click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { event: ev1 }
      })

      layout.openDialog.mockClear()
      const createBtn = fixture.nativeElement.querySelector('.modal-footer .btn-primary') as HTMLButtonElement
      createBtn.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { day: '2026-03-10', event: null }
      })
    })
  })
})
