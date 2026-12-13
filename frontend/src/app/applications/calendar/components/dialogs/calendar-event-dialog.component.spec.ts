import { HttpErrorResponse } from '@angular/common/http'
import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideL10nTranslation } from 'angular-l10n'
import { BsModalRef } from 'ngx-bootstrap/modal'
import { Observable, of, Subject, throwError } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LayoutService } from '../../../../layout/layout.service'
import type { CalendarSource } from '../../interfaces/calendar.interface'
import { CalendarService } from '../../services/calendar.service'
import { CalendarStateService } from '../../services/calendar-state.service'
import { makeCollaborativeSource, makeEvent, makePersonalSource, makePreferences } from '../../testing/calendar-test.utils'
import { CalendarEventDeleteDialogComponent } from './calendar-event-delete-dialog.component'
import { CalendarEventDialogComponent } from './calendar-event-dialog.component'

const layout = {
  openDialog: vi.fn(),
  closeDialog: vi.fn(),
  sendNotification: vi.fn()
}

const state = {
  calendars: signal<CalendarSource[]>([makePersonalSource()]),
  createEvent: vi.fn<(...args: unknown[]) => Observable<unknown>>(),
  updateEvent: vi.fn<(...args: unknown[]) => Observable<unknown>>(),
  deleteEvent: vi.fn<(...args: unknown[]) => Observable<void>>(),
  refresh: vi.fn()
}

const api = {
  getConflicts: vi.fn<(...args: unknown[]) => Observable<unknown>>()
}

const l10nProviders = () =>
  provideL10nTranslation({
    format: 'language',
    providers: [],
    cache: false,
    keySeparator: '.',
    defaultLocale: { language: 'en' },
    schema: [{ locale: { language: 'en' } }]
  })

function setup<T>(component: new () => T, inputs: Partial<T>): ComponentFixture<T> {
  TestBed.configureTestingModule({
    providers: [
      l10nProviders(),
      { provide: LayoutService, useValue: layout },
      { provide: CalendarStateService, useValue: state },
      { provide: CalendarService, useValue: api }
    ]
  })
  const fixture = TestBed.createComponent(component)
  Object.assign(fixture.componentInstance as object, inputs)
  fixture.detectChanges()
  return fixture
}

const query = <E extends HTMLElement>(fixture: ComponentFixture<unknown>, selector: string): E => fixture.nativeElement.querySelector(selector)

function type(fixture: ComponentFixture<unknown>, selector: string, value: string) {
  const input = query<HTMLInputElement>(fixture, selector)
  input.value = value
  input.dispatchEvent(new Event('input'))
  input.dispatchEvent(new Event('blur'))
  fixture.detectChanges()
}

const submit = (fixture: ComponentFixture<unknown>) => {
  query<HTMLFormElement>(fixture, 'form').dispatchEvent(new Event('submit'))
  fixture.detectChanges()
}

const submitButton = (fixture: ComponentFixture<unknown>) => query<HTMLButtonElement>(fixture, 'button[type="submit"]')

// Sent along with every write of a personal event
const personal = { calendarId: null, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }

describe('CalendarEventDialogComponent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.calendars.set([makePersonalSource()])
    api.getConflicts.mockReturnValue(of({ conflicts: [] }))
  })

  describe('create mode', () => {
    it('should open on the preselected day with a 09:00-10:00 slot and no delete button', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      const form = fixture.componentInstance['form']
      expect(form.getRawValue()).toMatchObject({ title: '', allDay: false, startTime: '09:00', endTime: '10:00' })
      expect(form.controls.startDate.value).toEqual(new Date(2026, 2, 10))
      expect(form.controls.endDate.value).toEqual(new Date(2026, 2, 10))
      expect(fixture.nativeElement.textContent).not.toContain('Delete')
      expect(query(fixture, '#calendar-event-start-time')).not.toBeNull()
    })

    it('should open on the preselected day and clicked slot time', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10', time: '14:00' })
      const form = fixture.componentInstance['form']
      expect(form.getRawValue()).toMatchObject({ title: '', allDay: false, startTime: '14:00', endTime: '15:00' })
      expect(form.controls.startDate.value).toEqual(new Date(2026, 2, 10))
      expect(form.controls.endDate.value).toEqual(new Date(2026, 2, 10))
    })

    it('should open as a free all-day event on the preselected day, without time fields', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10', allDay: true })
      const form = fixture.componentInstance['form']
      expect(form.getRawValue()).toMatchObject({ allDay: true, busyStatus: 'free' })
      expect(form.controls.startDate.value).toEqual(new Date(2026, 2, 10))
      expect(form.controls.endDate.value).toEqual(new Date(2026, 2, 10))
      expect(form.controls.startTime.disabled).toBe(true)
      expect(query(fixture, '#calendar-event-start-time')).toBeNull()
    })

    it('should disable the submit while the title is empty and not call the API', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      expect(submitButton(fixture).disabled).toBe(true)
      submit(fixture)
      expect(state.createEvent).not.toHaveBeenCalled()
    })

    it('should show an accessible error once the title was touched and left empty', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      type(fixture, '#calendar-event-title', '   ')
      const error = query(fixture, '#calendar-event-title-error')
      expect(error.getAttribute('role')).toBe('alert')
      expect(query(fixture, '#calendar-event-title').getAttribute('aria-describedby')).toBe('calendar-event-title-error')
      expect(query(fixture, '#calendar-event-title').getAttribute('aria-invalid')).toBe('true')
    })

    it('should create the event, notify and close', () => {
      state.createEvent.mockReturnValue(of(makeEvent()))
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      type(fixture, '#calendar-event-title', '  Planning ')
      expect(submitButton(fixture).disabled).toBe(false)
      submit(fixture)
      expect(state.createEvent).toHaveBeenCalledWith({
        ...personal,
        title: 'Planning',
        allDay: false,
        busyStatus: 'busy',
        startAt: new Date(2026, 2, 10, 9, 0).toISOString(),
        endAt: new Date(2026, 2, 10, 10, 0).toISOString()
      })
      expect(layout.sendNotification).toHaveBeenCalledWith('success', 'calendar_event_created', 'Planning')
      expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    })

    it('should create an all-day event with the same UTC day at both bounds', () => {
      state.createEvent.mockReturnValue(of(makeEvent()))
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      type(fixture, '#calendar-event-title', 'Holiday')
      const allDay = query<HTMLInputElement>(fixture, '#calendar-event-all-day')
      allDay.click()
      fixture.detectChanges()
      // times are meaningless for an all-day event
      expect(query(fixture, '#calendar-event-start-time')).toBeNull()
      expect(query(fixture, '#calendar-event-end-time')).toBeNull()
      submit(fixture)
      expect(state.createEvent).toHaveBeenCalledWith({
        ...personal,
        title: 'Holiday',
        allDay: true,
        busyStatus: 'free',
        startAt: '2026-03-10T00:00:00.000Z',
        endAt: '2026-03-10T00:00:00.000Z'
      })
    })

    it('should reject an end before the start and show the range error', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      type(fixture, '#calendar-event-title', 'Planning')
      type(fixture, '#calendar-event-end-time', '08:00')
      expect(fixture.componentInstance['form'].hasError('calendarRange')).toBe(true)
      expect(submitButton(fixture).disabled).toBe(true)
      const error = query(fixture, '#calendar-event-end-error')
      expect(error.getAttribute('role')).toBe('alert')
      expect(error.textContent).toContain('calendar_error_range_timed')
      submit(fixture)
      expect(state.createEvent).not.toHaveBeenCalled()
    })

    it('should accept a one-day all-day range but reject an inverted one', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      const form = fixture.componentInstance['form']
      form.controls.allDay.setValue(true)
      expect(form.valid).toBe(false) // title still empty
      form.controls.title.setValue('Holiday')
      expect(form.valid).toBe(true)
      form.controls.endDate.setValue(new Date(2026, 2, 9))
      expect(form.hasError('calendarRange')).toBe(true)
    })

    it('should keep the dialog open and report an API error', () => {
      state.createEvent.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })))
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      type(fixture, '#calendar-event-title', 'Planning')
      submit(fixture)
      expect(layout.closeDialog).not.toHaveBeenCalled()
      expect(layout.sendNotification).toHaveBeenCalledWith('error', 'calendar_error_create', 'Planning', expect.any(HttpErrorResponse))
      expect(state.refresh).not.toHaveBeenCalled()
      expect(submitButton(fixture).disabled).toBe(false)
    })

    it('should not submit twice while a request is pending', () => {
      const pending = new Subject<unknown>()
      state.createEvent.mockReturnValue(pending.asObservable())
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      type(fixture, '#calendar-event-title', 'Planning')
      submit(fixture)
      submit(fixture)
      expect(state.createEvent).toHaveBeenCalledTimes(1)
      expect(submitButton(fixture).disabled).toBe(true)
      expect(query(fixture, '.spinner-border')).not.toBeNull()
    })
  })

  describe('all-day switch on a slot ending at midnight', () => {
    const toggleAllDay = (fixture: ComponentFixture<unknown>) => {
      query<HTMLInputElement>(fixture, '#calendar-event-all-day').click()
      fixture.detectChanges()
    }
    // 23:00 on March 10th to 00:00 on March 11th, as preset when the dialog is opened after 22:00
    const lateSlot = (fixture: ComponentFixture<CalendarEventDialogComponent>) => {
      const form = fixture.componentInstance['form']
      form.patchValue({ title: 'Late', startTime: '23:00', endDate: new Date(2026, 2, 11), endTime: '00:00' })
      fixture.detectChanges()
      return form
    }

    it('should keep a one-day event', () => {
      state.createEvent.mockReturnValue(of(makeEvent()))
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      const form = lateSlot(fixture)
      toggleAllDay(fixture)
      expect(form.controls.endDate.value).toEqual(new Date(2026, 2, 10))
      submit(fixture)
      expect(state.createEvent).toHaveBeenCalledWith({
        ...personal,
        title: 'Late',
        allDay: true,
        busyStatus: 'free',
        startAt: '2026-03-10T00:00:00.000Z',
        endAt: '2026-03-10T00:00:00.000Z'
      })
    })

    it('should restore the end date when the switch is turned off again', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      const form = lateSlot(fixture)
      toggleAllDay(fixture)
      toggleAllDay(fixture)
      expect(form.controls.endDate.value).toEqual(new Date(2026, 2, 11))
      expect(form.valid).toBe(true)
    })

    it('should keep the end date picked by the user while the event was all-day', () => {
      const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
      const form = lateSlot(fixture)
      toggleAllDay(fixture)
      form.controls.endDate.setValue(new Date(2026, 2, 14))
      toggleAllDay(fixture)
      expect(form.controls.endDate.value).toEqual(new Date(2026, 2, 14))
    })
  })

  describe('own modal', () => {
    const OWN_ID = 42
    const setupInModal = () => {
      TestBed.overrideProvider(BsModalRef, { useValue: { id: OWN_ID } })
      return setup(CalendarEventDialogComponent, { day: '2026-03-10' })
    }

    it('should close its own modal when a request completes, whatever dialog is on top by then', () => {
      const pending = new Subject<unknown>()
      state.createEvent.mockReturnValue(pending.asObservable())
      const fixture = setupInModal()
      type(fixture, '#calendar-event-title', 'Planning')
      submit(fixture)
      expect(layout.closeDialog).not.toHaveBeenCalled()

      pending.next(makeEvent())
      expect(layout.closeDialog).toHaveBeenCalledTimes(1)
      expect(layout.closeDialog).toHaveBeenCalledWith(null, OWN_ID)
    })
  })

  describe('edit mode', () => {
    const event = () =>
      makeEvent({
        id: 7,
        title: 'Planning',
        startAt: new Date(2026, 2, 10, 9, 0).toISOString(),
        endAt: new Date(2026, 2, 10, 10, 0).toISOString(),
        location: 'Room 1'
      })

    it('should load the event and keep the save button disabled until something changes', () => {
      const fixture = setup(CalendarEventDialogComponent, { event: event() })
      expect(fixture.componentInstance['form'].getRawValue()).toMatchObject({
        title: 'Planning',
        allDay: false,
        startTime: '09:00',
        endTime: '10:00',
        location: 'Room 1'
      })
      expect(submitButton(fixture).disabled).toBe(true)
      submit(fixture)
      expect(state.updateEvent).not.toHaveBeenCalled()
    })

    it('should send only the changed field', () => {
      state.updateEvent.mockReturnValue(of(makeEvent()))
      const fixture = setup(CalendarEventDialogComponent, { event: event() })
      type(fixture, '#calendar-event-title', 'Retro')
      expect(submitButton(fixture).disabled).toBe(false)
      submit(fixture)
      expect(state.updateEvent).toHaveBeenCalledWith(7, { ...personal, title: 'Retro' })
      expect(layout.sendNotification).toHaveBeenCalledWith('success', 'calendar_event_updated', 'Retro')
      expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    })

    it('should send null for an emptied optional field', () => {
      state.updateEvent.mockReturnValue(of(makeEvent()))
      const fixture = setup(CalendarEventDialogComponent, { event: event() })
      type(fixture, '#calendar-event-location', '')
      submit(fixture)
      expect(state.updateEvent).toHaveBeenCalledWith(7, { ...personal, location: null })
    })

    it('should disable the save button again when the change is reverted', () => {
      const fixture = setup(CalendarEventDialogComponent, { event: event() })
      type(fixture, '#calendar-event-title', 'Retro')
      expect(submitButton(fixture).disabled).toBe(false)
      type(fixture, '#calendar-event-title', 'Planning')
      expect(submitButton(fixture).disabled).toBe(true)
    })

    it('should send allDay, startAt and endAt together when the event becomes all-day', () => {
      state.updateEvent.mockReturnValue(of(makeEvent()))
      const fixture = setup(CalendarEventDialogComponent, { event: event() })
      query<HTMLInputElement>(fixture, '#calendar-event-all-day').click()
      fixture.detectChanges()
      submit(fixture)
      expect(state.updateEvent).toHaveBeenCalledWith(7, {
        ...personal,
        allDay: true,
        busyStatus: 'free',
        startAt: '2026-03-10T00:00:00.000Z',
        endAt: '2026-03-10T00:00:00.000Z'
      })
    })

    it('should initialize an all-day event from its UTC days (inclusive end) and keep the times hidden', () => {
      const allDay = makeEvent({ id: 8, allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-12T00:00:00.000Z' })
      const fixture = setup(CalendarEventDialogComponent, { event: allDay })
      const form = fixture.componentInstance['form']
      expect(form.controls.allDay.value).toBe(true)
      expect(form.controls.startDate.value).toEqual(new Date(2026, 2, 10))
      expect(form.controls.endDate.value).toEqual(new Date(2026, 2, 11))
      expect(form.controls.startTime.disabled).toBe(true)
      expect(query(fixture, '#calendar-event-start-time')).toBeNull()
      expect(submitButton(fixture).disabled).toBe(true)
    })

    it('should close, notify and refresh when the event no longer exists (404)', () => {
      state.updateEvent.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })))
      const fixture = setup(CalendarEventDialogComponent, { event: event() })
      type(fixture, '#calendar-event-title', 'Retro')
      submit(fixture)
      expect(layout.sendNotification).toHaveBeenCalledWith('error', 'calendar_event_not_found', 'Retro')
      expect(state.refresh).toHaveBeenCalledTimes(1)
      expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    })

    it('should keep the dialog open on another API error', () => {
      state.updateEvent.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400 })))
      const fixture = setup(CalendarEventDialogComponent, { event: event() })
      type(fixture, '#calendar-event-title', 'Retro')
      submit(fixture)
      expect(layout.closeDialog).not.toHaveBeenCalled()
      expect(layout.sendNotification).toHaveBeenCalledWith('error', 'calendar_error_update', 'Retro', expect.any(HttpErrorResponse))
    })

    it('should only offer the delete button when the event can be deleted', () => {
      const withDelete = setup(CalendarEventDialogComponent, { event: event() })
      expect(withDelete.nativeElement.textContent).toContain('Delete')
      TestBed.resetTestingModule()
      const withoutDelete = setup(CalendarEventDialogComponent, { event: makeEvent({ canDelete: false }) })
      expect(withoutDelete.nativeElement.textContent).not.toContain('Delete')
    })

    it('should open the delete dialog and close itself once the event is deleted', () => {
      const deleted = new Subject<void>()
      layout.openDialog.mockReturnValue({ content: { deleted } })
      const fixture = setup(CalendarEventDialogComponent, { event: event() })
      const deleteButton = [...fixture.nativeElement.querySelectorAll('button')].find((b: HTMLButtonElement) => b.textContent.includes('Delete'))
      deleteButton.click()
      expect(layout.openDialog).toHaveBeenCalledWith(CalendarEventDeleteDialogComponent, 'sm', {
        initialState: { event: fixture.componentInstance.event }
      })
      expect(layout.closeDialog).not.toHaveBeenCalled()
      deleted.next()
      expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    })
  })
})

describe('CalendarEventDialogComponent availability and conflicts', () => {
  const conflict = (id: number, overrides: Record<string, unknown> = {}) => ({
    id,
    title: `Busy slot ${id}`,
    startAt: new Date(2026, 2, 10, 9, 30).toISOString(),
    endAt: new Date(2026, 2, 10, 10, 30).toISOString(),
    allDay: false,
    ...overrides
  })
  const conflictError = (conflicts = [conflict(1)]) => new HttpErrorResponse({ status: 409, error: { code: 'CALENDAR_CONFLICT_WARNING', conflicts } })

  const busySwitch = (fixture: ComponentFixture<unknown>) => query<HTMLInputElement>(fixture, '#calendar-event-busy')
  const click = (fixture: ComponentFixture<unknown>, selector: string) => {
    query<HTMLInputElement>(fixture, selector).click()
    fixture.detectChanges()
  }
  const card = (fixture: ComponentFixture<unknown>) => query(fixture, '.calendar-event-conflicts .alert-warning')

  const create = () => {
    const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
    type(fixture, '#calendar-event-title', 'Planning')
    return fixture
  }
  const edit = (overrides: Parameters<typeof makeEvent>[0] = {}) =>
    setup(CalendarEventDialogComponent, {
      event: makeEvent({
        id: 7,
        title: 'Planning',
        startAt: new Date(2026, 2, 10, 9, 0).toISOString(),
        endAt: new Date(2026, 2, 10, 10, 0).toISOString(),
        ...overrides
      })
    })

  beforeEach(() => {
    vi.clearAllMocks()
    state.calendars.set([makePersonalSource()])
    api.getConflicts.mockReturnValue(of({ conflicts: [] }))
    state.createEvent.mockReturnValue(of(makeEvent()))
    state.updateEvent.mockReturnValue(of(makeEvent()))
  })

  it('should default to busy, to free when all-day, and keep the later choice of the user', () => {
    const fixture = create()
    const form = fixture.componentInstance['form']
    expect(busySwitch(fixture).checked).toBe(true)
    click(fixture, '#calendar-event-all-day')
    expect(form.controls.busyStatus.value).toBe('free')
    expect(busySwitch(fixture).checked).toBe(false)
    click(fixture, '#calendar-event-busy')
    expect(form.controls.busyStatus.value).toBe('busy')
    click(fixture, '#calendar-event-all-day')
    expect(form.controls.busyStatus.value).toBe('busy')
  })

  it('should restore the stored availability when the all-day switch is reverted on an edition', () => {
    const fixture = edit({ busyStatus: 'free' })
    click(fixture, '#calendar-event-all-day')
    click(fixture, '#calendar-event-all-day')
    expect(busySwitch(fixture).checked).toBe(false)
    expect(submitButton(fixture).disabled).toBe(true)
  })

  it('should describe the availability next to the switch', () => {
    const fixture = create()
    const description = () => query(fixture, `#${busySwitch(fixture).getAttribute('aria-describedby')}`).textContent
    expect(description()).toContain('calendar_busy')
    click(fixture, '#calendar-event-busy')
    expect(description()).toContain('calendar_free')
  })

  it('should not check the conflicts of a free event', () => {
    const fixture = create()
    click(fixture, '#calendar-event-busy')
    submit(fixture)
    expect(api.getConflicts).not.toHaveBeenCalled()
    expect(state.createEvent).toHaveBeenCalledWith(expect.objectContaining({ busyStatus: 'free' }))
  })

  it('should not check the conflicts when only the title of an event changes', () => {
    const fixture = edit()
    type(fixture, '#calendar-event-title', 'Retro')
    submit(fixture)
    expect(api.getConflicts).not.toHaveBeenCalled()
    expect(state.updateEvent).toHaveBeenCalledWith(7, { ...personal, title: 'Retro' })
  })

  it('should show the conflicts and send nothing on the first submit', () => {
    const conflicts = [conflict(1), conflict(2, { title: '', allDay: true }), ...[3, 4, 5, 6, 7].map((id) => conflict(id))]
    api.getConflicts.mockReturnValue(of({ conflicts }))
    const fixture = create()
    const region = query(fixture, '.calendar-event-conflicts')
    // the live region exists before its content, otherwise it is not announced
    expect(region.getAttribute('role')).toBe('status')
    expect(region.getAttribute('aria-live')).toBe('polite')
    submit(fixture)

    expect(state.createEvent).not.toHaveBeenCalled()
    expect(layout.closeDialog).not.toHaveBeenCalled()
    const items = [...card(fixture).querySelectorAll('li')]
    expect(items).toHaveLength(5)
    expect(items[0].textContent).toContain('Busy slot 1')
    expect(items[0].textContent).toContain('2026')
    expect(items[0].textContent).not.toContain('calendar_all_day')
    // a conflict without title is only reported as busy
    expect(items[1].textContent).toContain('calendar_busy')
    expect(items[1].textContent).toContain('calendar_all_day')
    expect(card(fixture).textContent).toContain('calendar_more_events')
    expect(submitButton(fixture).textContent).toContain('calendar_save_anyway')
    expect(submitButton(fixture).disabled).toBe(false)
  })

  it('should send ignoreConflicts on the second submit', () => {
    api.getConflicts.mockReturnValue(of({ conflicts: [conflict(1)] }))
    const fixture = create()
    submit(fixture)
    type(fixture, '#calendar-event-title', 'Retro')
    submit(fixture)
    expect(api.getConflicts).toHaveBeenCalledTimes(1)
    expect(state.createEvent).toHaveBeenCalledTimes(1)
    expect(state.createEvent).toHaveBeenCalledWith(expect.objectContaining({ title: 'Retro', ignoreConflicts: true }))
    expect(layout.closeDialog).toHaveBeenCalledTimes(1)
  })

  it('should exclude the edited event from the check and confirm the update', () => {
    api.getConflicts.mockReturnValue(of({ conflicts: [conflict(1)] }))
    const fixture = edit()
    type(fixture, '#calendar-event-end-time', '10:30')
    submit(fixture)
    expect(api.getConflicts).toHaveBeenCalledWith(expect.objectContaining({ excludeEventId: 7 }))
    expect(state.updateEvent).not.toHaveBeenCalled()
    submit(fixture)
    expect(state.updateEvent).toHaveBeenCalledWith(7, expect.objectContaining({ ignoreConflicts: true }))
  })

  it.each([
    ['the time', (fixture: ComponentFixture<unknown>) => type(fixture, '#calendar-event-end-time', '11:00')],
    ['the all-day switch', (fixture: ComponentFixture<unknown>) => click(fixture, '#calendar-event-all-day')],
    ['the availability', (fixture: ComponentFixture<unknown>) => click(fixture, '#calendar-event-busy')]
  ])('should forget the conflicts when the user changes %s', (_field, change) => {
    api.getConflicts.mockReturnValue(of({ conflicts: [conflict(1)] }))
    const fixture = create()
    submit(fixture)
    expect(card(fixture)).not.toBeNull()
    change(fixture)
    expect(card(fixture)).toBeNull()
    expect(submitButton(fixture).textContent).toContain('calendar_create_event')
  })

  it('should show the card of a 409 from the server, without any toast, and allow to override it', () => {
    state.createEvent.mockReturnValueOnce(throwError(() => conflictError()))
    const fixture = create()
    submit(fixture)
    expect(card(fixture).textContent).toContain('Busy slot 1')
    expect(layout.sendNotification).not.toHaveBeenCalled()
    expect(layout.closeDialog).not.toHaveBeenCalled()
    expect(submitButton(fixture).disabled).toBe(false)
    submit(fixture)
    expect(state.createEvent).toHaveBeenLastCalledWith(expect.objectContaining({ ignoreConflicts: true }))
    expect(layout.closeDialog).toHaveBeenCalledTimes(1)
  })

  it('should report another 409 as an error', () => {
    state.createEvent.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { message: 'other' } })))
    const fixture = create()
    submit(fixture)
    expect(card(fixture)).toBeNull()
    expect(layout.sendNotification).toHaveBeenCalledWith('error', 'calendar_error_create', 'Planning', expect.any(HttpErrorResponse))
  })

  it('should still save when the check fails: the server has the last word', () => {
    api.getConflicts.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })))
    const fixture = create()
    submit(fixture)
    expect(state.createEvent).toHaveBeenCalledTimes(1)
    expect(state.createEvent.mock.calls[0][0]).not.toHaveProperty('ignoreConflicts')
  })

  it('should not check or submit twice while the check is pending', () => {
    api.getConflicts.mockReturnValue(new Subject<unknown>())
    const fixture = create()
    submit(fixture)
    submit(fixture)
    expect(api.getConflicts).toHaveBeenCalledTimes(1)
    expect(submitButton(fixture).disabled).toBe(true)
    expect(state.createEvent).not.toHaveBeenCalled()
  })

  it('should drop the answer of a check for a slot the user has changed meanwhile', () => {
    const pending = new Subject<unknown>()
    api.getConflicts.mockReturnValue(pending)
    const fixture = create()
    submit(fixture)
    type(fixture, '#calendar-event-end-time', '11:00')
    pending.next({ conflicts: [] })
    fixture.detectChanges()
    expect(state.createEvent).not.toHaveBeenCalled()
    expect(card(fixture)).toBeNull()
    expect(submitButton(fixture).disabled).toBe(false)
  })

  it('should not write anything when the dialog is closed during the check', () => {
    const pending = new Subject<unknown>()
    api.getConflicts.mockReturnValue(pending)
    const fixture = create()
    submit(fixture)
    fixture.destroy()
    pending.next({ conflicts: [] })
    expect(state.createEvent).not.toHaveBeenCalled()
  })
})

describe('CalendarEventDialogComponent calendar selection and blocked slots', () => {
  const room = () => makeCollaborativeSource(3, { name: 'Room A', color: '#2e8b47', conflictPolicy: 'block' })
  const team = () => makeCollaborativeSource(4, { name: 'Team' })
  const readOnly = () => makeCollaborativeSource(5, { name: 'Read only', role: 1, canCreate: false })
  const hidden = makePreferences({ visibleInOverlay: false })

  const conflict = (overrides: Record<string, unknown> = {}) => ({
    id: 1,
    calendarId: 3,
    calendarName: 'Room A',
    calendarColor: '#2e8b47',
    title: 'Board meeting',
    masked: false,
    startAt: new Date(2026, 2, 10, 9, 30).toISOString(),
    endAt: new Date(2026, 2, 10, 10, 30).toISOString(),
    allDay: false,
    busyStatus: 'busy',
    ...overrides
  })
  const blockedError = () => new HttpErrorResponse({ status: 409, error: { code: 'CALENDAR_CONFLICT_BLOCKED', conflicts: [conflict()] } })

  const select = (fixture: ComponentFixture<unknown>) => query<HTMLSelectElement>(fixture, '#calendar-event-calendar')
  const options = (fixture: ComponentFixture<unknown>) => [...select(fixture).options].map((option) => option.textContent.trim())
  const selected = (fixture: ComponentFixture<unknown>) => options(fixture)[select(fixture).selectedIndex]
  const choose = (fixture: ComponentFixture<unknown>, index: number) => {
    select(fixture).selectedIndex = index
    select(fixture).dispatchEvent(new Event('change'))
    fixture.detectChanges()
  }
  const dotColor = (fixture: ComponentFixture<unknown>, scope: string) => query(fixture, `${scope} .calendar-event-dot`).style.backgroundColor
  const card = (fixture: ComponentFixture<unknown>) => query(fixture, '.calendar-event-conflicts .alert')

  const create = () => {
    const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
    type(fixture, '#calendar-event-title', 'Planning')
    return fixture
  }
  const editRoomEvent = () =>
    setup(CalendarEventDialogComponent, {
      event: makeEvent({
        id: 7,
        calendarId: 3,
        calendarName: 'Room A',
        scope: 'collaborative',
        title: 'Planning',
        startAt: new Date(2026, 2, 10, 9, 0).toISOString(),
        endAt: new Date(2026, 2, 10, 10, 0).toISOString()
      })
    })

  beforeEach(() => {
    vi.clearAllMocks()
    state.calendars.set([makePersonalSource(), room(), team(), readOnly()])
    api.getConflicts.mockReturnValue(of({ blocking: false, conflicts: [] }))
    state.createEvent.mockReturnValue(of(makeEvent()))
    state.updateEvent.mockReturnValue(of(makeEvent()))
  })

  it('should offer the calendars the user can write to, the personal one preselected', () => {
    const fixture = create()
    expect(options(fixture)).toEqual(['calendar_source_personal', 'Room A', 'Team'])
    expect(selected(fixture)).toBe('calendar_source_personal')
    expect(query(fixture, 'label[for="calendar-event-calendar"]').textContent).toContain('calendar_field')
  })

  it('should create in the chosen calendar and show its color', () => {
    const fixture = create()
    choose(fixture, 1)
    expect(dotColor(fixture, '.input-group-text')).toBe('#2e8b47')
    submit(fixture)
    expect(api.getConflicts).toHaveBeenCalledWith(expect.objectContaining({ calendarId: 3, timezone: personal.timezone }))
    expect(state.createEvent).toHaveBeenCalledWith(expect.objectContaining({ calendarId: 3, timezone: personal.timezone }))
  })

  it('should preselect the first displayed calendar when the personal one is hidden, and keep the hidden one offered', () => {
    state.calendars.set([makePersonalSource({ preferences: hidden }), room(), team()])
    const fixture = create()
    expect(options(fixture)).toEqual(['calendar_source_personal (calendar_hidden)', 'Room A', 'Team'])
    expect(selected(fixture)).toBe('Room A')
    expect(query(fixture, '#calendar-event-calendar-hint')).toBeNull()

    choose(fixture, 0)
    expect(query(fixture, '#calendar-event-calendar-hint').textContent).toContain('calendar_hidden_hint')
    expect(select(fixture).getAttribute('aria-describedby')).toBe('calendar-event-calendar-hint')
  })

  it('should fall back to a hidden calendar when none of the writable ones is displayed', () => {
    state.calendars.set([makePersonalSource({ canCreate: false }), makeCollaborativeSource(4, { name: 'Team', preferences: hidden })])
    const fixture = create()
    expect(selected(fixture)).toBe('Team (calendar_hidden)')
    submit(fixture)
    expect(state.createEvent).toHaveBeenCalledWith(expect.objectContaining({ calendarId: 4 }))
  })

  it('should not create anything without a writable calendar', () => {
    state.calendars.set([readOnly()])
    const fixture = create()
    expect(submitButton(fixture).disabled).toBe(true)
    submit(fixture)
    expect(api.getConflicts).not.toHaveBeenCalled()
    expect(state.createEvent).not.toHaveBeenCalled()
  })

  it('should show the calendar of an edited event without letting it change', () => {
    const fixture = editRoomEvent()
    expect(select(fixture)).toBeNull()
    expect(query(fixture, '.calendar-event-calendar').textContent).toContain('Room A')
    expect(dotColor(fixture, '.calendar-event-calendar')).toBe('#2e8b47')
    type(fixture, '#calendar-event-end-time', '10:30')
    submit(fixture)
    expect(api.getConflicts).toHaveBeenCalledWith(expect.objectContaining({ calendarId: 3, excludeEventId: 7 }))
    expect(state.updateEvent).toHaveBeenCalledWith(7, expect.objectContaining({ calendarId: 3 }))
  })

  it('should refuse a slot the check reports as blocking', () => {
    api.getConflicts.mockReturnValue(of({ blocking: true, conflicts: [conflict(), conflict({ id: 2, calendarId: 4, calendarName: 'Team' })] }))
    const fixture = create()
    submit(fixture)

    expect(card(fixture).classList).toContain('alert-danger')
    expect(card(fixture).classList).not.toContain('alert-warning')
    expect(card(fixture).textContent).toContain('calendar_conflict_blocked_in')
    const items = [...card(fixture).querySelectorAll('li')]
    expect(items[0].textContent).toContain('Board meeting')
    expect(items[0].textContent).toContain('calendar_blocked_by')
    expect(items[0].textContent).toContain('Room A')
    // the overlap with a `warn` calendar is listed, but it is not the one blocking
    expect(items[1].textContent).not.toContain('calendar_blocked_by')
    expect(submitButton(fixture).textContent).not.toContain('calendar_save_anyway')
    expect(submitButton(fixture).disabled).toBe(true)
    expect(submitButton(fixture).getAttribute('aria-describedby')).toBe(card(fixture).id)

    submit(fixture)
    expect(state.createEvent).not.toHaveBeenCalled()
  })

  it('should show the red card of a 409 block, without toast nor override', () => {
    state.createEvent.mockReturnValue(throwError(() => blockedError()))
    const fixture = create()
    submit(fixture)
    expect(card(fixture).classList).toContain('alert-danger')
    expect(layout.sendNotification).not.toHaveBeenCalled()
    expect(layout.closeDialog).not.toHaveBeenCalled()
    expect(submitButton(fixture).disabled).toBe(true)
    submit(fixture)
    expect(state.createEvent).toHaveBeenCalledTimes(1)
  })

  it('should turn a confirmed warning into a block when the server refuses the slot meanwhile', () => {
    api.getConflicts.mockReturnValue(of({ blocking: false, conflicts: [conflict({ calendarId: 4, calendarName: 'Team' })] }))
    state.createEvent.mockReturnValue(throwError(() => blockedError()))
    const fixture = create()
    submit(fixture)
    expect(card(fixture).classList).toContain('alert-warning')
    expect(submitButton(fixture).textContent).toContain('calendar_save_anyway')
    submit(fixture)
    expect(state.createEvent).toHaveBeenCalledWith(expect.objectContaining({ ignoreConflicts: true }))
    expect(card(fixture).classList).toContain('alert-danger')
    expect(submitButton(fixture).disabled).toBe(true)
  })

  it('should show a masked conflict as busy under the name of its calendar, never with a title', () => {
    api.getConflicts.mockReturnValue(of({ blocking: true, conflicts: [conflict({ masked: true, title: 'Secret' })] }))
    const fixture = create()
    submit(fixture)
    expect(card(fixture).textContent).not.toContain('Secret')
    expect(card(fixture).textContent).toContain('calendar_busy')
    expect(card(fixture).textContent).toContain('Room A')
  })

  it.each([
    ['the calendar', (fixture: ComponentFixture<unknown>) => choose(fixture, 2)],
    ['the time', (fixture: ComponentFixture<unknown>) => type(fixture, '#calendar-event-end-time', '11:00')],
    ['the all-day switch', (fixture: ComponentFixture<unknown>) => query<HTMLInputElement>(fixture, '#calendar-event-all-day').click()],
    ['the availability', (fixture: ComponentFixture<unknown>) => query<HTMLInputElement>(fixture, '#calendar-event-busy').click()]
  ])('should lift the block when the user changes %s', (_field, change) => {
    api.getConflicts.mockReturnValue(of({ blocking: true, conflicts: [conflict()] }))
    const fixture = create()
    submit(fixture)
    expect(card(fixture)).not.toBeNull()
    change(fixture)
    fixture.detectChanges()
    expect(card(fixture)).toBeNull()
    expect(submitButton(fixture).disabled).toBe(false)
  })

  it('should drop the answer of a check for a calendar the user has left meanwhile', () => {
    const pending = new Subject<unknown>()
    api.getConflicts.mockReturnValue(pending)
    const fixture = create()
    submit(fixture)
    choose(fixture, 1)
    pending.next({ blocking: true, conflicts: [conflict()] })
    fixture.detectChanges()
    expect(card(fixture)).toBeNull()
    expect(state.createEvent).not.toHaveBeenCalled()
    expect(submitButton(fixture).disabled).toBe(false)
  })
})

describe('CalendarEventDeleteDialogComponent', () => {
  const event = () => makeEvent({ id: 9, title: 'Planning' })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  const deleteButton = (fixture: ComponentFixture<unknown>) => query<HTMLButtonElement>(fixture, 'button.btn-danger')

  it('should confirm with the title and the date of the event', () => {
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: event() })
    expect(fixture.nativeElement.textContent).toContain('Planning')
    expect(fixture.componentInstance['period']).toContain('2026')
  })

  it('should delete, notify, close and emit', () => {
    state.deleteEvent.mockReturnValue(of(undefined))
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: event() })
    const emitted = vi.fn()
    fixture.componentInstance.deleted.subscribe(emitted)
    deleteButton(fixture).click()
    expect(state.deleteEvent).toHaveBeenCalledWith(9, undefined)
    expect(layout.sendNotification).toHaveBeenCalledWith('success', 'calendar_event_deleted', 'Planning')
    expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    expect(emitted).toHaveBeenCalledTimes(1)
  })

  it('should notify, refresh and close on 404', () => {
    state.deleteEvent.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })))
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: event() })
    const emitted = vi.fn()
    fixture.componentInstance.deleted.subscribe(emitted)
    deleteButton(fixture).click()
    expect(layout.sendNotification).toHaveBeenCalledWith('error', 'calendar_event_not_found', 'Planning')
    expect(state.refresh).toHaveBeenCalledTimes(1)
    expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    expect(emitted).toHaveBeenCalledTimes(1)
  })

  it('should stay open and allow a retry on another error', () => {
    state.deleteEvent.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })))
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: event() })
    const emitted = vi.fn()
    fixture.componentInstance.deleted.subscribe(emitted)
    deleteButton(fixture).click()
    fixture.detectChanges()
    expect(layout.closeDialog).not.toHaveBeenCalled()
    expect(emitted).not.toHaveBeenCalled()
    expect(state.refresh).not.toHaveBeenCalled()
    expect(layout.sendNotification).toHaveBeenCalledWith('error', 'calendar_error_delete', 'Planning', expect.any(HttpErrorResponse))
    expect(deleteButton(fixture).disabled).toBe(false)
  })

  it('should close its own modal when the request completes after another dialog was opened', () => {
    const pending = new Subject<void>()
    state.deleteEvent.mockReturnValue(pending.asObservable())
    TestBed.overrideProvider(BsModalRef, { useValue: { id: 7 } })
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: event() })
    deleteButton(fixture).click()
    pending.next()
    expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    expect(layout.closeDialog).toHaveBeenCalledWith(null, 7)
  })

  it('should escape the title only where the toast body is rendered as HTML', () => {
    state.deleteEvent.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })))
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: makeEvent({ id: 9, title: '<b>"R&D"</b>' }) })
    deleteButton(fixture).click()
    expect(layout.sendNotification).toHaveBeenCalledWith(
      'error',
      'calendar_error_delete',
      '&lt;b&gt;&quot;R&amp;D&quot;&lt;/b&gt;',
      expect.any(HttpErrorResponse)
    )

    // plain text toast: the title stays readable
    state.deleteEvent.mockReturnValue(of(undefined))
    fixture.componentInstance['submitted'].set(false)
    fixture.detectChanges()
    deleteButton(fixture).click()
    expect(layout.sendNotification).toHaveBeenLastCalledWith('success', 'calendar_event_deleted', '<b>"R&D"</b>')
  })

  it('should not send the request twice while it is pending', () => {
    state.deleteEvent.mockReturnValue(new Subject<void>().asObservable())
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: event() })
    deleteButton(fixture).click()
    fixture.detectChanges()
    expect(deleteButton(fixture).disabled).toBe(true)
    fixture.componentInstance.onSubmit()
    expect(state.deleteEvent).toHaveBeenCalledTimes(1)
  })

  it('should only close when cancelled', () => {
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: event() })
    query<HTMLButtonElement>(fixture, 'button.btn-secondary').click()
    expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    expect(state.deleteEvent).not.toHaveBeenCalled()
  })
})

describe('notify members', () => {
  const team = (notifyOnEvents = false) => makeCollaborativeSource(4, { name: 'Team', preferences: makePreferences({ notifyOnEvents }) })
  const CHECKBOX = '#calendar-event-notify'
  const DELETE_CHECKBOX = '#calendar-event-delete-notify'

  const checkbox = (fixture: ComponentFixture<unknown>) => query<HTMLInputElement>(fixture, CHECKBOX)
  const toggle = (fixture: ComponentFixture<unknown>, selector = CHECKBOX) => {
    query<HTMLInputElement>(fixture, selector).click()
    fixture.detectChanges()
  }
  const choose = (fixture: ComponentFixture<unknown>, index: number) => {
    const select = query<HTMLSelectElement>(fixture, '#calendar-event-calendar')
    select.selectedIndex = index
    select.dispatchEvent(new Event('change'))
    fixture.detectChanges()
  }
  const create = () => {
    const fixture = setup(CalendarEventDialogComponent, { day: '2026-03-10' })
    type(fixture, '#calendar-event-title', 'Planning')
    return fixture
  }
  const teamEvent = () => makeEvent({ id: 7, calendarId: 4, scope: 'collaborative', title: 'Planning' })
  const edit = () => setup(CalendarEventDialogComponent, { event: teamEvent() })
  const created = () => state.createEvent.mock.calls[0][0] as Record<string, unknown>
  const updated = () => state.updateEvent.mock.calls[0][1] as Record<string, unknown>

  beforeEach(() => {
    vi.clearAllMocks()
    state.calendars.set([makePersonalSource({ canCreate: false }), team()])
    api.getConflicts.mockReturnValue(of({ blocking: false, conflicts: [] }))
    state.createEvent.mockReturnValue(of(makeEvent()))
    state.updateEvent.mockReturnValue(of(makeEvent()))
    state.deleteEvent.mockReturnValue(of(undefined))
  })

  it('should neither offer nor send it for a personal event', () => {
    state.calendars.set([makePersonalSource({ preferences: makePreferences({ notifyOnEvents: true }) }), team(true)])
    const fixture = create()
    expect(checkbox(fixture)).toBeNull()
    submit(fixture)
    expect(created()).not.toHaveProperty('notifyMembers')
  })

  it('should keep the choice of the user from a calendar to another', () => {
    state.calendars.set([makePersonalSource(), team(true), makeCollaborativeSource(6, { preferences: makePreferences({ notifyOnEvents: true }) })])
    const fixture = create()
    choose(fixture, 1)
    expect(checkbox(fixture).checked).toBe(false)
    toggle(fixture)
    choose(fixture, 2)
    expect(checkbox(fixture).checked).toBe(true)
  })

  it.each([false, true])('should start unchecked and send nothing for a new event (preference %s)', (preference) => {
    state.calendars.set([team(preference)])
    const fixture = create()
    expect(checkbox(fixture).checked).toBe(false)
    submit(fixture)
    expect(created()).not.toHaveProperty('notifyMembers')
  })

  it.each([false, true])('should notify every member of a new event when the box is checked (preference %s)', (preference) => {
    state.calendars.set([team(preference)])
    const fixture = create()
    toggle(fixture)
    submit(fixture)
    expect(created()['notifyMembers']).toBe(true)
  })

  it('should notify nobody when the user checks the box of a new event and unchecks it again', () => {
    const fixture = create()
    toggle(fixture)
    toggle(fixture)
    submit(fixture)
    expect(created()['notifyMembers']).toBe(false)
  })

  it('should keep the choice when saving in spite of the conflicts', () => {
    api.getConflicts.mockReturnValue(of({ blocking: false, conflicts: [{ id: 1, calendarId: 4, title: 'Busy', ...teamEventPeriod() }] }))
    const fixture = create()
    toggle(fixture)
    submit(fixture)
    expect(state.createEvent).not.toHaveBeenCalled()
    submit(fixture)
    expect(created()).toMatchObject({ notifyMembers: true, ignoreConflicts: true })
  })

  it.each([false, true])('should start unchecked and send nothing with an update (preference %s)', (preference) => {
    state.calendars.set([team(preference)])
    const fixture = edit()
    expect(checkbox(fixture).checked).toBe(false)
    type(fixture, '#calendar-event-title', 'Retro')
    submit(fixture)
    expect(updated()).not.toHaveProperty('notifyMembers')
  })

  it('should notify every member of an update when the box is checked', () => {
    const fixture = edit()
    toggle(fixture)
    type(fixture, '#calendar-event-title', 'Retro')
    submit(fixture)
    expect(updated()['notifyMembers']).toBe(true)
  })

  it('should notify nobody when the user checks the box and unchecks it again', () => {
    const fixture = edit()
    toggle(fixture)
    toggle(fixture)
    type(fixture, '#calendar-event-title', 'Retro')
    submit(fixture)
    expect(updated()['notifyMembers']).toBe(false)
  })

  it('should not be a change to save by itself', () => {
    const fixture = edit()
    toggle(fixture)
    expect(submitButton(fixture).disabled).toBe(true)
  })

  it.each([false, true])('should not notify every member of a deletion by default (preference %s)', (preference) => {
    state.calendars.set([team(preference)])
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: teamEvent() })
    expect(query<HTMLInputElement>(fixture, DELETE_CHECKBOX).checked).toBe(false)
    query<HTMLButtonElement>(fixture, 'button.btn-danger').click()
    expect(state.deleteEvent).toHaveBeenCalledWith(7, undefined)
  })

  it('should notify every member of a deletion when the box is checked', () => {
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: teamEvent() })
    toggle(fixture, DELETE_CHECKBOX)
    query<HTMLButtonElement>(fixture, 'button.btn-danger').click()
    expect(state.deleteEvent).toHaveBeenCalledWith(7, true)
  })

  it('should delete without notifying when the user checks the box and unchecks it again', () => {
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: teamEvent() })
    toggle(fixture, DELETE_CHECKBOX)
    toggle(fixture, DELETE_CHECKBOX)
    query<HTMLButtonElement>(fixture, 'button.btn-danger').click()
    expect(state.deleteEvent).toHaveBeenCalledWith(7, false)
  })

  it('should not offer it to delete a personal event', () => {
    const fixture = setup(CalendarEventDeleteDialogComponent, { event: makeEvent({ id: 9 }) })
    expect(query(fixture, DELETE_CHECKBOX)).toBeNull()
  })
})

function teamEventPeriod() {
  return { startAt: new Date(2026, 2, 10, 9, 30).toISOString(), endAt: new Date(2026, 2, 10, 10, 30).toISOString(), allDay: false }
}
