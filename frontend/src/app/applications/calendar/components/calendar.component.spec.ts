import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideL10nTranslation } from 'angular-l10n'
import { BehaviorSubject } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LayoutService } from '../../../layout/layout.service'
import { NavbarSearchService } from '../../../layout/navbar/services/navbar-search.service'
import { CALENDAR_ICON, CALENDAR_PATH, CALENDAR_TITLE, CALENDAR_VIEW_MODE } from '../calendar.constants'
import type { CalendarSource, CalendarViewMode } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { CalendarStateService } from '../services/calendar-state.service'
import { makeEvent, withTimeZone } from '../testing/calendar-test.utils'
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
  const calendars = signal<CalendarSource[]>([{ id: 'personal', scope: 'personal', name: 'Personal', canCreate: true, isManager: true }])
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
    setView: vi.fn((mode: CalendarViewMode) => viewMode.set(mode)),
    today: vi.fn(),
    previous: vi.fn(),
    next: vi.fn(),
    refresh: vi.fn(),
    ensureLoaded: vi.fn()
  }
}

describe('CalendarComponent & views', () => {
  let state: ReturnType<typeof createMockState>
  let viewFilter: ReturnType<typeof signal<string>>
  let layout: {
    resizeEvent: BehaviorSubject<void | null>
    setBreadcrumbIcon: ReturnType<typeof vi.fn>
    setBreadcrumbNav: ReturnType<typeof vi.fn>
    openDialog: ReturnType<typeof vi.fn>
    closeDialog: ReturnType<typeof vi.fn>
    openUrl: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    state = createMockState()
    viewFilter = signal('')
    layout = {
      resizeEvent: new BehaviorSubject<void | null>(null),
      setBreadcrumbIcon: vi.fn(),
      setBreadcrumbNav: vi.fn(),
      openDialog: vi.fn(),
      closeDialog: vi.fn(),
      openUrl: vi.fn()
    }
  })

  function setupCalendar(): ComponentFixture<CalendarComponent> {
    TestBed.configureTestingModule({
      providers: [
        l10nProviders(),
        { provide: CalendarStateService, useValue: state },
        { provide: LayoutService, useValue: layout },
        { provide: NavbarSearchService, useValue: { viewFilter } }
      ]
    })
    const fixture = TestBed.createComponent(CalendarComponent)
    fixture.detectChanges()
    return fixture
  }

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
      const monthBtn = host.querySelectorAll<HTMLButtonElement>('.view-switch__option')[0]
      const listBtn = host.querySelectorAll<HTMLButtonElement>('.view-switch__option')[1]
      expect(monthBtn.getAttribute('aria-pressed')).toBe('true')
      expect(listBtn.getAttribute('aria-pressed')).toBe('false')

      listBtn.click()
      fixture.detectChanges()
      expect(state.setView).toHaveBeenCalledWith(CALENDAR_VIEW_MODE.LIST)
      expect(listBtn.getAttribute('aria-pressed')).toBe('true')

      host.querySelector<HTMLButtonElement>('.calendar-toolbar__today')?.click()
      expect(state.today).toHaveBeenCalledTimes(1)

      const navButtons = host.querySelectorAll<HTMLButtonElement>('.calendar-toolbar__nav button')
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

      state.calendars.set([{ id: 'personal', scope: 'personal', name: 'Personal', canCreate: true, isManager: true }])
      fixture.detectChanges()
      expect(newBtn.disabled).toBe(false)
      newBtn.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDialogComponent, 'md', {
        initialState: { day: '2026-03-01', event: null }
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

      // Read-only card hides edit/delete actions and does not open edit on click
      const readOnlyCard = daySections[0].querySelector<HTMLElement>('.calendar-event-card')!
      expect(readOnlyCard.querySelectorAll('.calendar-event-card__actions button').length).toBe(0)
      readOnlyCard.click()
      expect(layout.openDialog).not.toHaveBeenCalled()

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

      state.calendars.set([{ id: 'personal', scope: 'personal', name: 'Personal', canCreate: false, isManager: false }])
      fixture.detectChanges()
      expect(host.querySelector('.calendar-empty button')).toBeNull()
    })
  })

  describe('CalendarDayEventsDialogComponent', () => {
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
