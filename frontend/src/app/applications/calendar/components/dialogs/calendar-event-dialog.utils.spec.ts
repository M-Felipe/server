import { describe, expect, it } from 'vitest'
import { makeEvent, withTimeZone } from '../../testing/calendar-test.utils'
import {
  allDayEndBeforeMidnight,
  buildCreatePayload,
  buildInitialFormValue,
  buildUpdatePayload,
  type CalendarEventFormValue,
  formatEventPeriod,
  resolvePeriod
} from './calendar-event-dialog.utils'

const SAO_PAULO = 'America/Sao_Paulo' // UTC-3, no DST in 2026
const LOS_ANGELES = 'America/Los_Angeles' // UTC-7 (DST) in March
const AUCKLAND = 'Pacific/Auckland' // UTC+13 (DST) in March

// Recent ICU versions use a narrow no-break space before AM/PM
const plain = (text: string): string => text.replace(/\s/g, ' ')

const makeForm = (overrides: Partial<CalendarEventFormValue> = {}): CalendarEventFormValue => ({
  title: 'Planning',
  allDay: false,
  startDate: new Date(2026, 2, 10),
  startTime: '09:00',
  endDate: new Date(2026, 2, 10),
  endTime: '10:00',
  location: '',
  meetingUrl: '',
  description: '',
  ...overrides
})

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
        expect(payload).toEqual({ title: 'Planning', allDay: false, startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z' })
        expect(payload.startAt).not.toMatch(/[+-]\d{2}:\d{2}$/)
      })
    })

    it('should send a one-day all-day event as the same UTC day at both bounds, whatever the time zone', () => {
      for (const zone of [SAO_PAULO, LOS_ANGELES, AUCKLAND]) {
        withTimeZone(zone, () => {
          const payload = buildCreatePayload(makeForm({ allDay: true, endDate: new Date(2026, 2, 10), startTime: '', endTime: '' }))
          expect(payload).toEqual({ title: 'Planning', allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-10T00:00:00.000Z' })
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
        expect(Object.keys(bare).sort()).toEqual(['allDay', 'endAt', 'startAt', 'title'])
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
        expect(buildUpdatePayload(timedInitial(), timedInitial())).toBeNull()
        expect(buildUpdatePayload(allDayInitial(), allDayInitial())).toBeNull()
      })
    })

    it('should send the title only, trimmed', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(buildUpdatePayload(timedInitial(), { ...timedInitial(), title: ' Retro ' })).toEqual({ title: 'Retro' })
      })
    })

    it('should consider a title that only differs by surrounding blanks as unchanged', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(buildUpdatePayload(timedInitial(), { ...timedInitial(), title: '  Planning ' })).toBeNull()
      })
    })

    it('should send the dates only, as a pair, without the unchanged fields', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildUpdatePayload(timedInitial(), { ...timedInitial(), startTime: '10:00', endTime: '11:30' })
        expect(payload).toEqual({ startAt: '2026-03-10T13:00:00.000Z', endAt: '2026-03-10T14:30:00.000Z' })
      })
    })

    it('should send both bounds when only the end changed', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildUpdatePayload(timedInitial(), { ...timedInitial(), endDate: new Date(2026, 2, 11) })
        // the initial end time (10:00 local) is kept on the new end day
        expect(payload).toEqual({ startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-11T13:00:00.000Z' })
      })
    })

    it('should send the INCLUSIVE end day when the dates of an all-day event change', () => {
      for (const zone of [SAO_PAULO, LOS_ANGELES, AUCKLAND]) {
        withTimeZone(zone, () => {
          const payload = buildUpdatePayload(allDayInitial(), { ...allDayInitial(), endDate: new Date(2026, 2, 14) })
          expect(payload).toEqual({ startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-14T00:00:00.000Z' })
        })
      }
    })

    it('should ignore a change of the (hidden) times of an all-day event', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(buildUpdatePayload(allDayInitial(), { ...allDayInitial(), startTime: '17:00', endTime: '18:00' })).toBeNull()
      })
    })

    it('should send allDay + startAt + endAt together when an event becomes all-day', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildUpdatePayload(timedInitial(), { ...timedInitial(), allDay: true })
        expect(payload).toEqual({ allDay: true, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-10T00:00:00.000Z' })
      })
    })

    it('should send allDay + startAt + endAt together when an all-day event becomes timed', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildUpdatePayload(allDayInitial(), {
          ...allDayInitial(),
          allDay: false,
          startTime: '09:00',
          endDate: new Date(2026, 2, 10),
          endTime: '10:00'
        })
        expect(payload).toEqual({ allDay: false, startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:00:00.000Z' })
      })
    })

    it('should send the three keys even when the toggle is the only change', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildUpdatePayload(allDayInitial(), { ...allDayInitial(), allDay: false, endDate: new Date(2026, 2, 11) })
        expect(Object.keys(payload).sort()).toEqual(['allDay', 'endAt', 'startAt'])
      })
    })

    it('should clear emptied optional fields with null', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildUpdatePayload(timedInitial(), { ...timedInitial(), location: '', meetingUrl: '  ', description: '' })
        expect(payload).toEqual({ location: null, meetingUrl: null, description: null })
      })
    })

    it('should send only the optional field that changed', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(buildUpdatePayload(timedInitial(), { ...timedInitial(), location: 'Room 2' })).toEqual({ location: 'Room 2' })
        expect(buildUpdatePayload(makeForm(), { ...makeForm(), meetingUrl: 'https://meet.example.com/y' })).toEqual({
          meetingUrl: 'https://meet.example.com/y'
        })
      })
    })

    it('should combine several changes in one payload', () => {
      withTimeZone(SAO_PAULO, () => {
        const payload = buildUpdatePayload(timedInitial(), { ...timedInitial(), title: 'Retro', endTime: '10:30', description: '' })
        expect(payload).toEqual({ title: 'Retro', description: null, startAt: '2026-03-10T12:00:00.000Z', endAt: '2026-03-10T13:30:00.000Z' })
      })
    })

    it('should return null when the changed period is invalid or the title is blank', () => {
      withTimeZone(SAO_PAULO, () => {
        expect(buildUpdatePayload(timedInitial(), { ...timedInitial(), endTime: '08:00' })).toBeNull()
        expect(buildUpdatePayload(timedInitial(), { ...timedInitial(), title: ' ' })).toBeNull()
        expect(buildUpdatePayload(allDayInitial(), { ...allDayInitial(), endDate: new Date(2026, 2, 9) })).toBeNull()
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
            expect(buildUpdatePayload(initial, buildInitialFormValue(event))).toBeNull()
          }
        })
      }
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
