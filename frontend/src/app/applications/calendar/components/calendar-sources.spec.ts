import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router'
import { USER_PERMISSION } from '@sync-in-server/backend/src/applications/users/constants/user'
import { provideL10nTranslation } from 'angular-l10n'
import { BehaviorSubject, of, throwError } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LayoutService } from '../../../layout/layout.service'
import { NavbarSearchService } from '../../../layout/navbar/services/navbar-search.service'
import { UserService } from '../../users/user.service'
import { CALENDAR_COLOR_SWATCHES, CALENDAR_ROLE, CALENDAR_STORAGE_KEY, CALENDAR_VIEW_MODE } from '../calendar.constants'
import type { CalendarSource, CalendarViewMode } from '../interfaces/calendar.interface'
import { CalendarEventModel } from '../models/calendar-event.model'
import { CalendarService } from '../services/calendar.service'
import { CalendarStateService } from '../services/calendar-state.service'
import { makeCollaborativeSource, makeEvent, makeMaskedEventDto, makePersonalSource, makePreferences } from '../testing/calendar-test.utils'
import { CalendarSourcesPanelComponent } from './calendar-sources-panel.component'
import { CalendarComponent } from './calendar.component'
import { CalendarDayEventsDialogComponent } from './dialogs/calendar-day-events-dialog.component'
import { CalendarManageDialogComponent } from './dialogs/calendar-manage-dialog.component'
import { CalendarSourcesDialogComponent } from './dialogs/calendar-sources-dialog.component'

const TEAM = makeCollaborativeSource(3, { name: 'Team', color: '#112233', role: 3, isManager: true })
const OLD = makeCollaborativeSource(9, { name: 'Old', enabled: false, canCreate: false, canEdit: false, canDelete: false })

function createMockState() {
  const viewMode = signal<CalendarViewMode>(CALENDAR_VIEW_MODE.MONTH)
  return {
    viewMode,
    anchorDate: signal(new Date(2026, 2, 10)),
    calendars: signal<CalendarSource[]>([makePersonalSource(), TEAM]),
    events: signal<CalendarEventModel[]>([]),
    loading: signal(false),
    error: signal<string | null>(null),
    truncated: signal(false),
    noSelection: signal(false),
    sourcesError: signal(false),
    setPreference: vi.fn(() => of({})),
    setView: vi.fn((mode: CalendarViewMode) => viewMode.set(mode)),
    refresh: vi.fn(),
    ensureLoaded: vi.fn()
  }
}

describe('Calendar sources', () => {
  let state: ReturnType<typeof createMockState>
  let admin: boolean
  // Permissions of the user when `admin` is not enough to tell them
  let granted: USER_PERMISSION[] | null
  let layout: Record<'openDialog' | 'closeDialog' | 'sendNotification' | 'setBreadcrumbIcon' | 'setBreadcrumbNav' | 'openUrl', any> & {
    resizeEvent: BehaviorSubject<null>
  }

  beforeEach(() => {
    localStorage.clear()
    state = createMockState()
    admin = false
    granted = null
    layout = {
      resizeEvent: new BehaviorSubject(null),
      openDialog: vi.fn(),
      closeDialog: vi.fn(),
      sendNotification: vi.fn(),
      setBreadcrumbIcon: vi.fn(),
      setBreadcrumbNav: vi.fn(),
      openUrl: vi.fn()
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function configure() {
    TestBed.configureTestingModule({
      providers: [
        provideL10nTranslation({
          format: 'language',
          providers: [],
          cache: false,
          keySeparator: '|',
          defaultLocale: { language: 'en' },
          schema: [{ locale: { language: 'en' } }]
        }),
        { provide: CalendarStateService, useValue: state },
        { provide: CalendarService, useValue: {} },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: Router, useValue: {} },
        { provide: LayoutService, useValue: layout },
        { provide: NavbarSearchService, useValue: { viewFilter: signal('') } },
        { provide: UserService, useValue: { userHavePermission: (permission: USER_PERMISSION) => granted?.includes(permission) ?? admin } }
      ]
    })
  }

  function render<T>(component: new (...args: any[]) => T): { fixture: ComponentFixture<T>; host: HTMLElement } {
    configure()
    const fixture = TestBed.createComponent(component)
    fixture.detectChanges()
    return { fixture, host: fixture.nativeElement as HTMLElement }
  }

  const row = (host: HTMLElement, key: string) => host.querySelector<HTMLElement>(`[data-source="${key}"]`)!
  const checkbox = (host: HTMLElement, key: string) => row(host, key).querySelector<HTMLInputElement>('input[type="checkbox"]')!
  const colorToggle = (host: HTMLElement, key: string) => row(host, key).querySelector<HTMLButtonElement>('[data-color-toggle]')!

  describe('panel', () => {
    it('should list the calendars with a labelled checkbox and save the visibility', () => {
      state.calendars.set([makePersonalSource(), { ...TEAM, preferences: makePreferences({ visibleInOverlay: false }) }])
      const { host } = render(CalendarSourcesPanelComponent)

      expect([...host.querySelectorAll('[data-source]')].map((el) => el.getAttribute('data-source'))).toEqual(['personal', 'cal:3'])
      expect(checkbox(host, 'personal').checked).toBe(true)
      expect(checkbox(host, 'cal:3').checked).toBe(false)
      const label = row(host, 'cal:3').querySelector('label')!
      expect(label.htmlFor).toBe(checkbox(host, 'cal:3').id)
      expect(label.textContent).toContain('Team')
      expect(label.textContent).toContain('calendar_role_manager')

      checkbox(host, 'cal:3').click()
      expect(state.setPreference).toHaveBeenCalledWith('cal:3', { visibleInOverlay: true })
      checkbox(host, 'personal').click()
      expect(state.setPreference).toHaveBeenLastCalledWith('personal', { visibleInOverlay: false })
    })

    it('should pick a color in a radio group, restore the default one and close with Escape', () => {
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      const toggle = colorToggle(host, 'cal:3')
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
      toggle.click()
      fixture.detectChanges()
      expect(toggle.getAttribute('aria-expanded')).toBe('true')

      const radios = row(host, 'cal:3').querySelectorAll<HTMLInputElement>('[role="radiogroup"] input[type="radio"]')
      expect(radios.length).toBe(CALENDAR_COLOR_SWATCHES.length)
      expect([...radios].some((radio) => radio.checked)).toBe(false)
      const reset = row(host, 'cal:3').querySelector<HTMLButtonElement>('.calendar-palette__reset')!
      expect(reset.disabled).toBe(true)

      radios[1].click()
      expect(state.setPreference).toHaveBeenCalledWith('cal:3', { colorOverride: CALENDAR_COLOR_SWATCHES[1].value })

      state.calendars.set([{ ...TEAM, preferences: makePreferences({ colorOverride: CALENDAR_COLOR_SWATCHES[1].value }) }])
      fixture.detectChanges()
      expect(row(host, 'cal:3').style.getPropertyValue('--cal-event-color')).toBe(CALENDAR_COLOR_SWATCHES[1].value)
      reset.click()
      fixture.detectChanges()
      expect(state.setPreference).toHaveBeenLastCalledWith('cal:3', { colorOverride: null })
      expect(host.querySelector('.calendar-palette')).toBeNull()

      colorToggle(host, 'cal:3').click()
      fixture.detectChanges()
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      const stopPropagation = vi.spyOn(escape, 'stopPropagation')
      host.querySelector('.calendar-palette input')!.dispatchEvent(escape)
      fixture.detectChanges()
      expect(host.querySelector('.calendar-palette')).toBeNull()
      // a dialog around the panel must not be closed by the same key press
      expect(stopPropagation).toHaveBeenCalled()
    })

    const optionsToggle = (host: HTMLElement, key: string) => row(host, key).querySelector<HTMLButtonElement>('[data-options-toggle]')!
    const option = (host: HTMLElement, key: string, name: string) => row(host, key).querySelector<HTMLInputElement>(`[data-option="${name}"]`)!

    it('should offer only the conflict choice for the personal calendar', () => {
      state.calendars.set([makePersonalSource({ preferences: makePreferences({ notifyOnEvents: true }) })])
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      optionsToggle(host, 'personal').click()
      fixture.detectChanges()
      expect(option(host, 'personal', 'notifyOnEvents')).toBeNull()

      option(host, 'personal', 'includeInConflictCheck').click()
      expect(state.setPreference).toHaveBeenCalledTimes(1)
      expect(state.setPreference).toHaveBeenCalledWith('personal', { includeInConflictCheck: false })
    })

    it('should save the notification and conflict choices of a collaborative calendar', () => {
      const key = 'cal:3'
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      const toggle = optionsToggle(host, key)
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
      toggle.click()
      fixture.detectChanges()
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
      expect(option(host, key, 'notifyOnEvents').checked).toBe(false)
      expect(option(host, key, 'includeInConflictCheck').checked).toBe(true)

      option(host, key, 'notifyOnEvents').click()
      expect(state.setPreference).toHaveBeenLastCalledWith(key, { notifyOnEvents: true })
      option(host, key, 'includeInConflictCheck').click()
      expect(state.setPreference).toHaveBeenLastCalledWith(key, { includeInConflictCheck: false })
    })

    it('should unfold a single panel at a time and give the focus back on Escape', () => {
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      colorToggle(host, 'cal:3').click()
      fixture.detectChanges()
      optionsToggle(host, 'cal:3').click()
      fixture.detectChanges()
      expect(host.querySelector('.calendar-palette')).toBeNull()
      expect(host.querySelector('.calendar-options')).not.toBeNull()

      const focus = vi.spyOn(optionsToggle(host, 'cal:3'), 'focus')
      option(host, 'cal:3', 'notifyOnEvents').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      fixture.detectChanges()
      expect(host.querySelector('.calendar-options')).toBeNull()
      expect(focus).toHaveBeenCalled()
    })

    it('should not offer notifications to a free/busy member', () => {
      state.calendars.set([makeCollaborativeSource(4, { role: CALENDAR_ROLE.FREE_BUSY })])
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      optionsToggle(host, 'cal:4').click()
      fixture.detectChanges()
      expect(option(host, 'cal:4', 'notifyOnEvents')).toBeNull()
      expect(option(host, 'cal:4', 'includeInConflictCheck')).not.toBeNull()
    })

    it('should lock a disabled calendar', () => {
      state.calendars.set([OLD])
      const { host } = render(CalendarSourcesPanelComponent)
      expect(checkbox(host, 'cal:9').disabled).toBe(true)
      expect(colorToggle(host, 'cal:9').disabled).toBe(true)
      expect(optionsToggle(host, 'cal:9').disabled).toBe(true)
      expect(row(host, 'cal:9').textContent).toContain('calendar_disabled')
    })

    it('should offer the management only to who may use it', () => {
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      expect(host.querySelector('.calendar-sources__create')).toBeNull()
      expect(row(host, 'personal').querySelector('.calendar-source__manage')).toBeNull()

      const managed = vi.fn()
      fixture.componentInstance.manageCalendar.subscribe(managed)
      row(host, 'cal:3').querySelector<HTMLButtonElement>('.calendar-source__manage')!.click()
      expect(managed).toHaveBeenCalledWith(TEAM)
    })

    it('should offer to leave a calendar managed by someone else, unless it is disabled', () => {
      const shared = makeCollaborativeSource(4, { name: 'Shared', role: 1 })
      state.calendars.set([makePersonalSource(), TEAM, shared, OLD])
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      const managed = vi.fn()
      fixture.componentInstance.manageCalendar.subscribe(managed)

      expect([...host.querySelectorAll('.calendar-source__leave')].map((el) => el.closest('[data-source]')!.getAttribute('data-source'))).toEqual([
        'cal:4'
      ])
      row(host, 'cal:4').querySelector<HTMLButtonElement>('.calendar-source__leave')!.click()
      expect(managed).toHaveBeenCalledWith(shared)
    })

    it.each([
      [[USER_PERMISSION.CALENDAR, USER_PERMISSION.CALENDAR_ADMIN], true],
      [[USER_PERMISSION.CALENDAR_ADMIN], false],
      [[USER_PERMISSION.CALENDAR], false]
    ])('should ask for both permissions to create a calendar (%s)', (permissions, offered) => {
      granted = permissions
      const { host } = render(CalendarSourcesPanelComponent)
      expect(!!host.querySelector('.calendar-sources__create')).toBe(offered)
    })

    it('should let a manager open a disabled calendar, its checkbox locked', () => {
      const disabled = makeCollaborativeSource(8, { name: 'Archive', role: 3, isManager: true, enabled: false, canCreate: false })
      state.calendars.set([disabled])
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      const managed = vi.fn()
      fixture.componentInstance.manageCalendar.subscribe(managed)

      expect(row(host, 'cal:8').textContent).toContain('calendar_disabled')
      expect(checkbox(host, 'cal:8').disabled).toBe(true)
      row(host, 'cal:8').querySelector<HTMLButtonElement>('.calendar-source__manage')!.click()
      expect(managed).toHaveBeenCalledWith(disabled)
    })

    it('should offer the creation of a calendar to a calendar administrator', () => {
      admin = true
      const { fixture, host } = render(CalendarSourcesPanelComponent)
      const created = vi.fn()
      fixture.componentInstance.createCalendar.subscribe(created)
      host.querySelector<HTMLButtonElement>('.calendar-sources__create')!.click()
      expect(created).toHaveBeenCalledTimes(1)
    })

    it('should report a loading failure with a retry, and a preference that could not be saved', () => {
      state.sourcesError.set(true)
      state.setPreference.mockReturnValue(throwError(() => new Error('refused')))
      const { host } = render(CalendarSourcesPanelComponent)
      const banner = host.querySelector('.calendar-sources__error')!
      expect(banner.textContent).toContain('calendar_sources_error')
      banner.querySelector('button')!.click()
      expect(state.refresh).toHaveBeenCalled()

      checkbox(host, 'cal:3').click()
      expect(layout.sendNotification).toHaveBeenCalledWith('error', 'calendar_preference_error', 'Team', expect.any(Error))
    })
  })

  describe('events', () => {
    const events = () => [
      makeEvent({ id: 1, title: 'Lunch', startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z' }),
      new CalendarEventModel(makeMaskedEventDto({ id: 2, startAt: '2026-03-10T14:00:00.000Z', endAt: '2026-03-10T15:00:00.000Z' }))
    ]

    beforeEach(() => {
      state.calendars.set([makePersonalSource(), { ...TEAM, preferences: makePreferences({ colorOverride: '#2e8b47' }) }])
      state.events.set(events())
    })

    it.each([
      [CALENDAR_VIEW_MODE.MONTH, '.calendar-chip'],
      [CALENDAR_VIEW_MODE.WEEK, '.calendar-week-event'],
      [CALENDAR_VIEW_MODE.LIST, '.calendar-event-card']
    ])('should color the events and show a masked one as busy in the %s view', (mode, selector) => {
      state.viewMode.set(mode)
      const { host } = render(CalendarComponent)
      const [own, masked] = host.querySelectorAll<HTMLElement>(selector)

      expect(own.style.getPropertyValue('--cal-event-color')).toBe('#1c68b0')
      expect(own.textContent).toContain('Lunch')
      expect(own.classList.contains(`${selector.slice(1)}--masked`)).toBe(false)

      // the color chosen by the user wins over the one of the calendar
      expect(masked.style.getPropertyValue('--cal-event-color')).toBe('#2e8b47')
      expect(masked.classList.contains(`${selector.slice(1)}--masked`)).toBe(true)
      expect(masked.textContent).toContain('calendar_busy')
      // the week view names the calendar in the tooltip only
      expect(`${masked.textContent} ${masked.title}`).toContain('Team')
      expect(masked.querySelector('.calendar-lock')).not.toBeNull()
      expect(masked.querySelector('.calendar-icon-btn')).toBeNull()
      masked.click()
      expect(layout.openDialog).not.toHaveBeenCalled()
    })

    it('should not name the calendar while a single one is displayed', () => {
      state.calendars.set([makePersonalSource({ preferences: makePreferences({ visibleInOverlay: false }) }), TEAM])
      state.viewMode.set(CALENDAR_VIEW_MODE.LIST)
      const { host } = render(CalendarComponent)
      expect(host.querySelector('.calendar-source-tag')).toBeNull()
    })

    it('should show a masked event as busy, without actions, in the day dialog', () => {
      configure()
      const fixture = TestBed.createComponent(CalendarDayEventsDialogComponent)
      fixture.componentInstance.day = '2026-03-10'
      fixture.detectChanges()
      const masked = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.calendar-day-dialog__item')[1]
      expect(masked.querySelector('.calendar-day-dialog__event-title')!.textContent!.trim()).toBe('calendar_busy')
      expect(masked.querySelector('.calendar-day-dialog__actions')).toBeNull()
      masked.click()
      expect(layout.openDialog).not.toHaveBeenCalled()
    })
  })

  describe('screen', () => {
    it('should show an empty state instead of the views when no calendar is selected', () => {
      state.noSelection.set(true)
      const { host } = render(CalendarComponent)
      expect(host.querySelector('.calendar-empty--selection')!.textContent).toContain('calendar_no_selection')
      expect(host.querySelector('app-calendar-month-view')).toBeNull()
    })

    it('should collapse the side panel on wide screens and remember it', () => {
      const { fixture, host } = render(CalendarComponent)
      const toggle = host.querySelector<HTMLButtonElement>('.calendar-toolbar__sources')!
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
      expect(host.querySelector('.calendar-side app-calendar-sources-panel')).not.toBeNull()

      toggle.click()
      fixture.detectChanges()
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
      expect(host.querySelector('.calendar-side')).toBeNull()
      expect(localStorage.getItem(CALENDAR_STORAGE_KEY.SOURCES_PANEL)).toBe('closed')
      expect(layout.openDialog).not.toHaveBeenCalled()
    })

    it('should open the panel in a dialog on narrow screens', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
      const { host } = render(CalendarComponent)
      const toggle = host.querySelector<HTMLButtonElement>('.calendar-toolbar__sources')!
      expect(host.querySelector('.calendar-side')).toBeNull()
      expect(toggle.getAttribute('aria-haspopup')).toBe('dialog')

      toggle.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarSourcesDialogComponent, 'sm', {
        initialState: { createCalendar: expect.any(Function), manageCalendar: expect.any(Function) }
      })
      layout.openDialog.mock.calls[0][2].initialState.manageCalendar(TEAM)
      expect(layout.openDialog).toHaveBeenLastCalledWith(CalendarManageDialogComponent, 'lg', { initialState: { source: TEAM } })
    })

    it('should open the creation and the management of a calendar from the panel', () => {
      admin = true
      const { host } = render(CalendarComponent)
      host.querySelector<HTMLButtonElement>('.calendar-sources__create')!.click()
      expect(layout.openDialog).toHaveBeenLastCalledWith(CalendarManageDialogComponent, 'lg')
      row(host, 'cal:3').querySelector<HTMLButtonElement>('.calendar-source__manage')!.click()
      expect(layout.openDialog).toHaveBeenLastCalledWith(CalendarManageDialogComponent, 'lg', { initialState: { source: TEAM } })
    })

    it('should render the panel in the dialog and close it', () => {
      const { host } = render(CalendarSourcesDialogComponent)
      expect(host.querySelectorAll('[data-source]').length).toBe(2)
      host.querySelector<HTMLButtonElement>('.modal-footer button')!.click()
      expect(layout.closeDialog).toHaveBeenCalled()
    })
  })
})
