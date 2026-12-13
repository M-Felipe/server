import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideL10nTranslation } from 'angular-l10n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarSlotSelection } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { makeEvent, withTimeZone } from '../testing/calendar-test.utils'
import { CalendarWeekViewComponent } from './calendar-week-view.component'

// Week of Sunday 2026-12-06 to Saturday 2026-12-12; "now" is Wednesday the 9th at 15:12
const WEEK_KEYS = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']
const TIME_ZONE = 'America/Sao_Paulo'

const localIso = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()

describe('CalendarWeekViewComponent', () => {
  let fixture: ComponentFixture<CalendarWeekViewComponent>
  let host: HTMLElement
  let slotClicks: CalendarSlotSelection[]
  let eventClicks: CalendarEventModel[]

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 9, 15, 12))
    TestBed.configureTestingModule({
      providers: [
        provideL10nTranslation({
          format: 'language',
          providers: [],
          cache: false,
          keySeparator: '|',
          defaultLocale: { language: 'en' },
          schema: [{ locale: { language: 'en' } }]
        })
      ]
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function setup(events: CalendarEventModel[] = [], canCreate = true): void {
    fixture = TestBed.createComponent(CalendarWeekViewComponent)
    fixture.componentRef.setInput('anchorDate', new Date(2026, 11, 9))
    fixture.componentRef.setInput('events', events)
    fixture.componentRef.setInput('canCreate', canCreate)
    slotClicks = []
    eventClicks = []
    fixture.componentInstance.slotClick.subscribe((slot) => slotClicks.push(slot))
    fixture.componentInstance.eventClick.subscribe((event) => eventClicks.push(event))
    host = fixture.nativeElement as HTMLElement
    // Focus only works on attached nodes
    document.body.appendChild(host)
    fixture.detectChanges()
  }

  const query = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)
  const slot = (day: string, time: string) => query(`[data-slot-day="${day}"][data-slot-time="${time}"]`)
  const eventIn = (day: string, id: number) => query<HTMLButtonElement>(`[data-day-overlay="${day}"] [data-event-id="${id}"]`)
  const geometry = (el: HTMLElement) => ({
    top: parseFloat(el.style.top),
    height: parseFloat(el.style.height),
    left: parseFloat(el.style.left),
    width: parseFloat(el.style.width)
  })

  async function press(target: HTMLElement, key: string): Promise<void> {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    // Focus is moved in a microtask
    await Promise.resolve()
    fixture.detectChanges()
  }

  describe('grid', () => {
    it('should render 7 columns from Sunday with weekday and day number, highlighting only today', () => {
      setup()
      const headers = [...host.querySelectorAll<HTMLElement>('[data-week-header]')]

      expect(headers.map((el) => el.getAttribute('data-week-header'))).toEqual(WEEK_KEYS)
      expect(headers.map((el) => el.querySelector('.calendar-week__day-number').textContent.trim())).toEqual(['6', '7', '8', '9', '10', '11', '12'])
      const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
      expect(headers.map((el) => el.querySelector('.calendar-week__weekday').textContent.trim())).toEqual(
        WEEK_KEYS.map((_, i) => weekday.format(new Date(2026, 11, 6 + i)))
      )
      const today = headers.filter((el) => el.classList.contains('calendar-week__day-header--today'))
      expect(today.map((el) => el.getAttribute('data-week-header'))).toEqual(['2026-12-09'])
      expect(today[0].getAttribute('aria-current')).toBe('date')
    })

    it('should scroll to the current hour only once the hour rows exist', () => {
      const writes: { value: number; rows: number }[] = []
      vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function (this: Element, value: number) {
        writes.push({ value, rows: this.querySelectorAll('.calendar-week__hour-row').length })
      })

      setup()

      // A real browser clamps `scrollTop` to 0 while the content is not there yet
      expect(writes).toEqual([{ value: 15 * 48, rows: 24 }])
    })
  })

  describe('events', () => {
    it('should position a 09:00-10:30 event proportionally to the 24h column', () => {
      withTimeZone(TIME_ZONE, () => {
        setup([makeEvent({ id: 1, startAt: localIso(9, 9), endAt: localIso(9, 10, 30) })])

        const { top, height, left, width } = geometry(eventIn('2026-12-09', 1))
        expect(top).toBeCloseTo(37.5, 4)
        expect(height).toBeCloseTo(6.25, 4)
        expect(left).toBe(0)
        expect(width).toBe(100)
      })
    })

    it('should clip a timed event per day and not leak one that ends at 00:00', () => {
      withTimeZone(TIME_ZONE, () => {
        setup([
          makeEvent({ id: 1, startAt: localIso(9, 22), endAt: localIso(10, 0) }),
          makeEvent({ id: 2, startAt: localIso(10, 23), endAt: localIso(11, 1) })
        ])

        expect(geometry(eventIn('2026-12-09', 1)).height).toBeCloseTo((2 / 24) * 100, 3)
        expect(eventIn('2026-12-10', 1)).toBeNull()
        expect(eventIn('2026-12-10', 2).classList).toContain('calendar-week-event--continues-after')
        expect(eventIn('2026-12-11', 2).classList).toContain('calendar-week-event--continues-before')
        expect(geometry(eventIn('2026-12-11', 2)).top).toBe(0)
      })
    })

    it('should put an all-day event in the top row on its UTC date, never in the hour grid', () => {
      withTimeZone(TIME_ZONE, () => {
        setup([makeEvent({ id: 7, title: 'Holiday', allDay: true, startAt: '2026-12-10T00:00:00.000Z', endAt: '2026-12-11T00:00:00.000Z' })])

        const withChip = WEEK_KEYS.filter((day) => query(`[data-allday-key="${day}"] .calendar-chip--all-day`))
        expect(withChip).toEqual(['2026-12-10'])
        expect(query('[data-event-id="7"]')).toBeNull()
      })
    })

    it('should place two overlapping events side by side and keep a later one full width', () => {
      withTimeZone(TIME_ZONE, () => {
        setup([
          makeEvent({ id: 1, startAt: localIso(9, 9), endAt: localIso(9, 10, 30) }),
          makeEvent({ id: 2, startAt: localIso(9, 9, 30), endAt: localIso(9, 11) }),
          makeEvent({ id: 3, startAt: localIso(9, 11), endAt: localIso(9, 12) })
        ])

        expect(geometry(eventIn('2026-12-09', 1))).toMatchObject({ left: 0, width: 50 })
        expect(geometry(eventIn('2026-12-09', 2))).toMatchObject({ left: 50, width: 50 })
        expect(geometry(eventIn('2026-12-09', 3))).toMatchObject({ left: 0, width: 100 })
      })
    })

    it('should open an event, read only or not, without also creating one', () => {
      const editable = makeEvent({ id: 1, startAt: localIso(9, 9), endAt: localIso(9, 10) })
      const readOnly = makeEvent({ id: 2, startAt: localIso(9, 13), endAt: localIso(9, 14), canEdit: false })
      setup([editable, readOnly])

      query('[data-event-id="1"]').click()
      query('[data-event-id="2"]').click()

      expect(eventClicks).toEqual([editable, readOnly])
      expect(slotClicks).toEqual([])
    })
  })

  describe('creation', () => {
    it('should emit the hour of a clicked slot, and an all-day selection for a clicked all-day cell', () => {
      setup()

      slot('2026-12-10', '14:00').click()
      query('[data-allday-key="2026-12-11"]').click()

      expect(slotClicks).toEqual([
        { day: '2026-12-10', time: '14:00' },
        { day: '2026-12-11', allDay: true }
      ])
    })

    it('should emit nothing when the calendar is read-only', async () => {
      setup([], false)

      slot('2026-12-10', '14:00').click()
      query('[data-allday-key="2026-12-11"]').click()
      await press(slot('2026-12-10', '14:00'), 'Enter')

      expect(slotClicks).toEqual([])
    })
  })

  describe('keyboard', () => {
    it('should keep a single tab stop, on the current hour of today', () => {
      setup()
      const stops = host.querySelectorAll<HTMLElement>('[data-slot-day][tabindex="0"]')

      expect(stops.length).toBe(1)
      expect(stops[0]).toBe(slot('2026-12-09', '15:00'))
    })

    it('should move focus and the tab stop with the arrows and create with Enter and Space', async () => {
      setup()

      await press(slot('2026-12-09', '15:00'), 'ArrowRight')
      await press(slot('2026-12-10', '15:00'), 'ArrowDown')

      const target = slot('2026-12-10', '16:00')
      expect(document.activeElement).toBe(target)
      expect(target.getAttribute('tabindex')).toBe('0')
      expect(slot('2026-12-09', '15:00').getAttribute('tabindex')).toBe('-1')

      await press(target, 'Enter')
      await press(target, ' ')
      expect(slotClicks).toEqual([
        { day: '2026-12-10', time: '16:00' },
        { day: '2026-12-10', time: '16:00' }
      ])
    })

    it('should reach the all-day cell with ArrowUp from 00:00, create there, and come back down', async () => {
      setup()

      await press(slot('2026-12-10', '00:00'), 'ArrowUp')
      const allDay = query('[data-allday-key="2026-12-10"]')
      expect(document.activeElement).toBe(allDay)

      await press(allDay, 'Enter')
      expect(slotClicks).toEqual([{ day: '2026-12-10', allDay: true }])

      await press(allDay, 'ArrowDown')
      expect(document.activeElement).toBe(slot('2026-12-10', '00:00'))
    })
  })
})
