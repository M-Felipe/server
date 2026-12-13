import { describe, expect, it } from 'vitest'
import { makeEvent, withTimeZone } from '../../testing/calendar-test.utils'
import {
  allDayEndBeforeMidnight,
  buildConflictCheckPayload,
  buildCreatePayload,
  buildInitialFormValue,
  buildUpdatePayload,
  type CalendarEventFormValue,
  formatEventPeriod,
  isSlotChanged,
  needsConflictCheck,
  resolvePeriod,
  withConflictOverride
} from './calendar-event-dialog.utils'

const SAO_PAULO = 'America/Sao_Paulo' // UTC-3, no DST in 2026
const LOS_ANGELES = 'America/Los_Angeles' // UTC-7 (DST) in March
const AUCKLAND = 'Pacific/Auckland' // UTC+13 (DST) in March

// Recent ICU versions use a narrow no-break space before AM/PM
const plain = (text: string): string => text.replace(/\s/g, ' ')

const makeForm = (overrides: Partial<CalendarEventFormValue> = {}): CalendarEventFormValue => ({
  calendarId: null,
  title: 'Planning',
  allDay: false,
  busyStatus: 'busy',
  startDate: new Date(2026, 2, 10),
  startTime: '09:00',
  endDate: new Date(2026, 2, 10),
  endTime: '10:00',
  location: '',
  meetingUrl: '',
  description: '',
  ...overrides
})

/* The changed fields of an update, without the destination that goes along with them */
const changesOf = (initial: CalendarEventFormValue, current: CalendarEventFormValue) => {
  const payload = buildUpdatePayload(initial, current)
  if (!payload) return null
  const { calendarId: _calendarId, timezone: _timezone, ...changes } = payload
  return changes
}

describe('calendar event dialog utils', () => {
  describe('allDayEndBeforeMidnight', () => {
    const march = (day: number) => new Date(2026, 2, day)

    it('should end the all-day version the day before when the timed period ends at midnight', () => {
      const lateNight = buildInitialFormValue(null, null, new Date(2026, 2, 10, 22, 30))
      expect(lateNight).toMatchObject({ startTime: '23:00', endTime: '00:00', endDate: march(11) })
      expect(allDayEndBeforeMidnight(lateNight)).toEqual(march(10))
    })

    it('should step back over a month boundary', () => {
      const form = makeForm({ startDate: march(30), endDate: new Date(2026, 3, 1), endTime: '00:00' })
      expect(allDayEndBeforeMidnight(form)).toEqual(march(31))
    })

    it.each([
      ['the end is not at midnight', { endDate: march(11), endTime: '00:30' }],
      ['the period starts and ends on the same day', { endDate: march(10), endTime: '00:00' }],
      ['the end date is missing', { endDate: null, endTime: '00:00' }]
    ])('should keep the end date when %s', (_case, overrides) => {
      expect(allDayEndBeforeMidnight(makeForm(overrides))).toBeNull()
    })
  })

  describe('buildInitialFormValue', () => {
    it('should start a new event on the preselected day, 09:00-10:00', () => {
      withTimeZone(SAO_PAULO, () => {
        const form = buildInitialFormValue(null, '2026-03-10')
        expect(form).toMatchObject({ title: '', allDay: false, startTime: '09:00', endTime: '10:00' })
        expect(form.startDate).toEqual(new Date(2026, 2, 10))
        expect(form.endDate).toEqual(new Date(2026, 2, 10))
      })
    })

    it('should start a new event at the preselected day and time (+1h), rolling over midnight at 23:00', () => {
      withTimeZone(SAO_PAULO, () => {
        const afternoon = buildInitialFormValue(null, '2026-03-10', new Date(), '14:00')
        expect(afternoon).toMatchObject({ allDay: false, startTime: '14:00', endTime: '15:00' })
        expect(afternoon.startDate).toEqual(new Date(2026, 2, 10))
        expect(afternoon.endDate).toEqual(new Date(2026, 2, 10))

        const late = buildInitialFormValue(null, '2026-03-10', new Date(), '23:00')
        expect(late).toMatchObject({ allDay: false, startTime: '23:00', endTime: '00:00' })
        expect(late.startDate).toEqual(new Date(2026, 2, 10))
        expect(late.endDate).toEqual(new Date(2026, 2, 11))
      })
    })

    it('should start a free all-day event on the preselected day only', () => {
      withTimeZone(SAO_PAULO, () => {
        const form = buildInitialFormValue(null, '2026-03-10', new Date(), null, true)
        expect(form).toMatchObject({ allDay: true, busyStatus: 'free' })
        expect(form.startDate).toEqual(new Date(2026, 2, 10))
        expect(form.endDate).toEqual(new Date(2026, 2, 10))
      })
    })

    it('should start a new event on the next full hour when no day is given', () => {
      withTimeZone(SAO_PAULO, () => {
        const form = buildInitialFormValue(null, null, new Date(2026, 2, 10, 14, 25))
        expect(form).toMatchObject({ startTime: '15:00', endTime: '16:00' })
        expect(form.startDate).toEqual(new Date(2026, 2, 10))
      })
    })

    it('should roll over to the next day at the end of the day', () => {
      withTimeZone(SAO_PAULO, () => {
        const form = buildInitialFormValue(null, null, new Date(2026, 2, 10, 23, 30))
        expect(form).toMatchObject({ startTime: '00:00', endTime: '01:00' })
        expect(form.startDate).toEqual(new Date(2026, 2, 11))
        expect(form.endDate).toEqual(new Date(2026, 2, 11))
      })
    })

    it('should read an all-day event from its UTC days, never from the local instant', () => {
      // `2026-03-10T00:00Z` is still March 9 in Los Angeles: the form must show March 10 to March 11 (inclusive end)
      const event = makeEvent({ allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-12T00:00:00.000Z' })
      for (const zone of [SAO_PAULO, LOS_ANGELES, AUCKLAND]) {
        withTimeZone(zone, () => {
          const form = buildInitialFormValue(event)
          expect(form.allDay).toBe(true)
          expect(form.startDate).toEqual(new Date(2026, 2, 10))
          expect(form.endDate).toEqual(new Date(2026, 2, 11))
        })
      }
    })

    it('should read a timed event from its local instants and keep the optional texts', () => {
      withTimeZone(SAO_PAULO, () => {
        const event = makeEvent({
          startAt: '2026-03-10T12:30:00.000Z',
          endAt: '2026-03-11T01:00:00.000Z',
          location: 'Room 1',
          meetingUrl: 'https://meet.example.com/x',
          description: 'Agenda'
        })
        const form = buildInitialFormValue(event)
        expect(form).toMatchObject({
          title: 'Event',
          allDay: false,
          startTime: '09:30',
          endTime: '22:00',
          location: 'Room 1',
          meetingUrl: 'https://meet.example.com/x',
          description: 'Agenda'
        })
        expect(form.startDate).toEqual(new Date(2026, 2, 10))
        expect(form.endDate).toEqual(new Date(2026, 2, 10))
      })
    })

    it('should turn null optional fields into empty strings', () => {
      const form = buildInitialFormValue(makeEvent())
      expect(form).toMatchObject({ location: '', meetingUrl: '', description: '' })
    })
  })

  describe('buildCreatePayload', () => {
    it('should send a timed event as UTC instants (Z, seconds at 0), never with an offset', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildCreatePayload(makeForm())
        expect(payload).toEqual({
          calendarId: null,
          timezone: SAO_PAULO,
          title: 'Planning',
          allDay: false,
          busyStatus: 'busy',
          startAt: '2026-03-10T12:00:00.000Z',
          endAt: '2026-03-10T13:00:00.000Z'
        })
        expect(payload.startAt).not.toMatch(/[+-]\d{2}:\d{2}$/)
      })
    })

    it('should send a one-day all-day event as the same UTC day at both bounds, whatever the time zone', () => {
      for (const zone of [SAO_PAULO, LOS_ANGELES, AUCKLAND]) {
        withTimeZone(zone, () => {
          const payload = buildCreatePayload(
            makeForm({ allDay: true, busyStatus: 'free', endDate: new Date(2026, 2, 10), startTime: '', endTime: '' })
          )
          expect(payload).toEqual({
            calendarId: null,
            timezone: zone,
            title: 'Planning',
            allDay: true,
            busyStatus: 'free',
            startAt: '2026-03-10T00:00:00.000Z',
            endAt: '2026-03-10T00:00:00.000Z'
          })
        })
      }
    })

    it('should send the INCLUSIVE last day of a multi-day all-day event', () => {
      for (const zone of [SAO_PAULO, LOS_ANGELES, AUCKLAND]) {
        withTimeZone(zone, () => {
          const payload = buildCreatePayload(makeForm({ allDay: true, endDate: new Date(2026, 2, 12) }))
          expect(payload).toMatchObject({ allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-12T00:00:00.000Z' })
        })
      }
    })

    it('should ignore the times of an all-day event', () => {
      withTimeZone(SAO_PAULO, () => {
        const withTimes = buildCreatePayload(makeForm({ allDay: true, startTime: '23:59', endTime: '00:01' }))
        const withoutTimes = buildCreatePayload(makeForm({ allDay: true, startTime: '', endTime: '' }))
        expect(withTimes).toEqual(withoutTimes)
      })
    })

    it('should trim the title, trim location and url, and only send the filled optional fields', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildCreatePayload(
          makeForm({ title: '  Planning  ', location: ' Room 1 ', meetingUrl: ' https://meet.example.com/x ', description: 'Agenda\nitem' })
        )
        expect(payload).toMatchObject({
          title: 'Planning',
          location: 'Room 1',
          meetingUrl: 'https://meet.example.com/x',
          description: 'Agenda\nitem'
        })
        const bare = buildCreatePayload(makeForm({ location: '  ', meetingUrl: ' ', description: '   ' }))
        expect(Object.keys(bare).sort()).toEqual(['allDay', 'busyStatus', 'calendarId', 'endAt', 'startAt', 'timezone', 'title'])
      })
    })

    it('should refuse an invalid period or a blank title', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(buildCreatePayload(makeForm({ endTime: '09:00' }))).toBeNull() // end === start
        expect(buildCreatePayload(makeForm({ endTime: '08:59' }))).toBeNull() // end before start
        expect(buildCreatePayload(makeForm({ allDay: true, endDate: new Date(2026, 2, 9) }))).toBeNull()
        expect(buildCreatePayload(makeForm({ startDate: null }))).toBeNull()
        expect(buildCreatePayload(makeForm({ startTime: '' }))).toBeNull()
        expect(buildCreatePayload(makeForm({ startDate: new Date('nope') }))).toBeNull()
        expect(buildCreatePayload(makeForm({ title: '   ' }))).toBeNull()
      })
    })

    it('should accept a timed event ending the next day', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(resolvePeriod(makeForm({ endDate: new Date(2026, 2, 11), endTime: '08:00' }))).toEqual({
          startAt: '2026-03-10T12:00:00.000Z',
          endAt: '2026-03-11T11:00:00.000Z'
        })
      })
    })
  })

  describe('buildUpdatePayload', () => {
    const timedInitial = () => makeForm({ location: 'Room 1', meetingUrl: 'https://meet.example.com/x', description: 'Agenda' })
    const allDayInitial = () => makeForm({ allDay: true, endDate: new Date(2026, 2, 11) })

    it('should return null (never `{}`) when nothing changed', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(changesOf(timedInitial(), timedInitial())).toBeNull()
        expect(changesOf(allDayInitial(), allDayInitial())).toBeNull()
      })
    })

    it('should send the title only, trimmed', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(changesOf(timedInitial(), { ...timedInitial(), title: ' Retro ' })).toEqual({ title: 'Retro' })
      })
    })

    it('should consider a title that only differs by surrounding blanks as unchanged', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(changesOf(timedInitial(), { ...timedInitial(), title: '  Planning ' })).toBeNull()
      })
    })

    it('should send the dates only, as a pair, without the unchanged fields', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = changesOf(timedInitial(), { ...timedInitial(), startTime: '10:00', endTime: '11:30' })
        expect(payload).toEqual({ startAt: '2026-03-10T13:00:00.000Z', endAt: '2026-03-10T14:30:00.000Z' })
      })
    })

    it('should send both bounds when only the end changed', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = changesOf(timedInitial(), { ...timedInitial(), endDate: new Date(2026, 2, 11) })
        // the initial end time (10:00 local) is kept on the new end day
        expect(payload).toEqual({ startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-11T13:00:00.000Z' })
      })
    })

    it('should send the INCLUSIVE end day when the dates of an all-day event change', () => {
      for (const zone of [SAO_PAULO, LOS_ANGELES, AUCKLAND]) {
        withTimeZone(zone, () => {
          const payload = changesOf(allDayInitial(), { ...allDayInitial(), endDate: new Date(2026, 2, 14) })
          expect(payload).toEqual({ startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-14T00:00:00.000Z' })
        })
      }
    })

    it('should ignore a change of the (hidden) times of an all-day event', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(changesOf(allDayInitial(), { ...allDayInitial(), startTime: '17:00', endTime: '18:00' })).toBeNull()
      })
    })

    it('should send allDay + startAt + endAt together when an event becomes all-day', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = changesOf(timedInitial(), { ...timedInitial(), allDay: true })
        // the server would otherwise reapply the default of the new mode
        expect(payload).toEqual({ allDay: true, busyStatus: 'busy', startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-10T00:00:00.000Z' })
      })
    })

    it('should send allDay + startAt + endAt together when an all-day event becomes timed', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = changesOf(allDayInitial(), {
          ...allDayInitial(),
          allDay: false,
          startTime: '09:00',
          endDate: new Date(2026, 2, 10),
          endTime: '10:00'
        })
        expect(payload).toEqual({ allDay: false, busyStatus: 'busy', startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z' })
      })
    })

    it('should send the three keys even when the toggle is the only change', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = changesOf(allDayInitial(), { ...allDayInitial(), allDay: false, endDate: new Date(2026, 2, 11) })
        expect(Object.keys(payload).sort()).toEqual(['allDay', 'busyStatus', 'endAt', 'startAt'])
      })
    })

    it('should clear emptied optional fields with null', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = changesOf(timedInitial(), { ...timedInitial(), location: '', meetingUrl: '  ', description: '' })
        expect(payload).toEqual({ location: null, meetingUrl: null, description: null })
      })
    })

    it('should send only the optional field that changed', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(changesOf(timedInitial(), { ...timedInitial(), location: 'Room 2' })).toEqual({ location: 'Room 2' })
        expect(changesOf(makeForm(), { ...makeForm(), meetingUrl: 'https://meet.example.com/y' })).toEqual({
          meetingUrl: 'https://meet.example.com/y'
        })
      })
    })

    it('should combine several changes in one payload', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = changesOf(timedInitial(), { ...timedInitial(), title: 'Retro', endTime: '10:30', description: '' })
        expect(payload).toEqual({ title: 'Retro', description: null, startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:30:00.000Z' })
      })
    })

    it('should return null when the changed period is invalid or the title is blank', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(changesOf(timedInitial(), { ...timedInitial(), endTime: '08:00' })).toBeNull()
        expect(changesOf(timedInitial(), { ...timedInitial(), title: ' ' })).toBeNull()
        expect(changesOf(allDayInitial(), { ...allDayInitial(), endDate: new Date(2026, 2, 9) })).toBeNull()
      })
    })

    it('should detect no change on an event loaded from the API (round trip)', () => {
      for (const zone of [SAO_PAULO, LOS_ANGELES, AUCKLAND]) {
        withTimeZone(zone, () => {
          for (const event of [
            makeEvent({ allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-12T00:00:00.000Z' }),
            makeEvent({ startAt: '2026-03-10T12:30:00.000Z', endAt: '2026-03-10T14:00:00.000Z', location: 'Room' })
          ]) {
            const initial = buildInitialFormValue(event)
            expect(changesOf(initial, buildInitialFormValue(event))).toBeNull()
          }
        })
      }
    })
  })

  describe('availability', () => {
    it('should start a new event as busy and load the stored availability of an event', () => {
      expect(buildInitialFormValue(null).busyStatus).toBe('busy')
      expect(buildInitialFormValue(null, '2026-03-10').busyStatus).toBe('busy')
      expect(buildInitialFormValue(makeEvent({ busyStatus: 'free' })).busyStatus).toBe('free')
      expect(buildInitialFormValue(makeEvent({ allDay: true, busyStatus: 'busy' })).busyStatus).toBe('busy')
    })

    it('should send the chosen availability on creation', () => {
      expect(buildCreatePayload(makeForm({ busyStatus: 'free' })).busyStatus).toBe('free')
    })

    it('should send the availability alone when it is the only change', () => {
      expect(changesOf(makeForm(), makeForm({ busyStatus: 'free' }))).toEqual({ busyStatus: 'free' })
    })

    it('should add ignoreConflicts only to a confirmed write', () => {
      expect(withConflictOverride({ title: 'x' }, true)).toEqual({ title: 'x', ignoreConflicts: true })
      expect(withConflictOverride({ title: 'x' }, false)).toEqual({ title: 'x' })
    })
  })

  describe('calendar and time zone', () => {
    it('should preselect the given calendar on creation and keep the one of an edited event', () => {
      expect(buildInitialFormValue(null).calendarId).toBeNull()
      expect(buildInitialFormValue(null, '2026-03-10', new Date(), '14:00', false, 3).calendarId).toBe(3)
      expect(buildInitialFormValue(makeEvent({ calendarId: 5 }), null, new Date(), null, false, 3).calendarId).toBe(5)
      expect(buildInitialFormValue(makeEvent(), null, new Date(), null, false, 3).calendarId).toBeNull()
    })

    it('should send the collaborative calendar and the time zone of the browser on creation', () => {
      withTimeZone(AUCKLAND, () => {
        expect(buildCreatePayload(makeForm({ calendarId: 3 }))).toMatchObject({ calendarId: 3, timezone: AUCKLAND })
      })
    })

    it('should send the calendar of the event and the time zone along with a change', () => {
      withTimeZone(SAO_PAULO, () => {
        const initial = makeForm({ calendarId: 3 })
        expect(buildUpdatePayload(initial, { ...initial, title: 'Retro' })).toEqual({ title: 'Retro', calendarId: 3, timezone: SAO_PAULO })
      })
    })

    // The API refuses an update made of the destination fields only
    it('should not turn the destination fields into a change', () => {
      expect(buildUpdatePayload(makeForm({ calendarId: 3 }), makeForm({ calendarId: 3 }))).toBeNull()
    })

    it('should omit a time zone that cannot be told', () => {
      expect(buildCreatePayload(makeForm(), '')).not.toHaveProperty('timezone')
      expect(buildConflictCheckPayload(makeForm(), undefined, '')).not.toHaveProperty('timezone')
      expect(buildUpdatePayload(makeForm(), makeForm({ title: 'Retro' }), '')).not.toHaveProperty('timezone')
    })

    it('should treat another calendar as another slot to check', () => {
      expect(isSlotChanged(makeForm({ calendarId: 3 }), makeForm({ calendarId: 4 }))).toBe(true)
      expect(isSlotChanged(makeForm(), makeForm({ calendarId: 3 }))).toBe(true)
      expect(isSlotChanged(makeForm({ calendarId: 3 }), makeForm({ calendarId: 3, title: 'Retro' }))).toBe(false)
      expect(needsConflictCheck(makeForm({ calendarId: 3 }), makeForm({ calendarId: 4 }), true)).toBe(true)
      expect(needsConflictCheck(makeForm({ calendarId: 3 }), makeForm({ calendarId: 4, busyStatus: 'free' }), true)).toBe(false)
    })
  })

  describe('needsConflictCheck', () => {
    const initial = () => makeForm()

    it.each<[string, Partial<CalendarEventFormValue>, boolean]>([
      ['a busy timed event', {}, true],
      ['a busy all-day event', { allDay: true }, true],
      ['a free event', { busyStatus: 'free' }, false]
    ])('should answer on creation for %s', (_case, overrides, expected) => {
      expect(needsConflictCheck(initial(), makeForm(overrides), false)).toBe(expected)
    })

    it.each<[string, Partial<CalendarEventFormValue>, boolean]>([
      ['nothing changed', {}, false],
      ['only the title and texts changed', { title: 'Retro', location: 'Room', description: 'd' }, false],
      ['the start time changed', { startTime: '09:30' }, true],
      ['the end date changed', { endDate: new Date(2026, 2, 11) }, true],
      ['the event becomes all-day and stays busy', { allDay: true }, true],
      ['the event becomes all-day and free', { allDay: true, busyStatus: 'free' }, false],
      ['the event becomes free', { busyStatus: 'free' }, false],
      ['the event is moved but free', { startTime: '09:30', busyStatus: 'free' }, false]
    ])('should answer on edition when %s', (_case, overrides, expected) => {
      expect(needsConflictCheck(initial(), makeForm(overrides), true)).toBe(expected)
    })

    it('should check a free event that becomes busy', () => {
      expect(needsConflictCheck(makeForm({ busyStatus: 'free' }), makeForm(), true)).toBe(true)
    })
  })

  describe('buildConflictCheckPayload', () => {
    it('should describe the slot of a timed event and exclude the edited one', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(buildConflictCheckPayload(makeForm({ calendarId: 3 }), 7)).toEqual({
          calendarId: 3,
          timezone: SAO_PAULO,
          startAt: '2026-03-10T12:00:00.000Z',
          endAt: '2026-03-10T13:00:00.000Z',
          allDay: false,
          busyStatus: 'busy',
          excludeEventId: 7
        })
      })
    })

    it('should send the inclusive days of an all-day event without any excluded id on creation', () => {
      expect(buildConflictCheckPayload(makeForm({ allDay: true, endDate: new Date(2026, 2, 12) }), undefined, SAO_PAULO)).toEqual({
        calendarId: null,
        timezone: SAO_PAULO,
        startAt: '2026-03-10T00:00:00.000Z',
        endAt: '2026-03-12T00:00:00.000Z',
        allDay: true,
        busyStatus: 'busy'
      })
    })

    it('should return null for an invalid period', () => {
      expect(buildConflictCheckPayload(makeForm({ startDate: null }))).toBeNull()
    })
  })

  describe('formatEventPeriod', () => {
    it('should describe a one-day all-day event with its day only', () => {
      withTimeZone(SAO_PAULO, () => {
        const event = makeEvent({ allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-11T00:00:00.000Z' })
        expect(plain(formatEventPeriod(event, 'en'))).toBe('Tuesday, March 10, 2026')
      })
    })

    it('should describe a multi-day all-day event with its inclusive days', () => {
      withTimeZone(LOS_ANGELES, () => {
        const event = makeEvent({ allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-13T00:00:00.000Z' })
        expect(plain(formatEventPeriod(event, 'en'))).toBe('Tuesday, March 10, 2026 – Thursday, March 12, 2026')
      })
    })

    it('should describe a same-day timed event with a time range', () => {
      withTimeZone(SAO_PAULO, () => {
        const event = makeEvent({ startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:30:00.000Z' })
        expect(plain(formatEventPeriod(event, 'en'))).toBe('Tuesday, March 10, 2026, 09:00 AM – 10:30 AM')
      })
    })

    it('should describe a timed event over several days with both days', () => {
      withTimeZone(SAO_PAULO, () => {
        const event = makeEvent({ startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-11T15:00:00.000Z' })
        expect(plain(formatEventPeriod(event, 'en'))).toBe('Tuesday, March 10, 2026, 09:00 AM – Wednesday, March 11, 2026, 12:00 PM')
      })
    })
  })
})
