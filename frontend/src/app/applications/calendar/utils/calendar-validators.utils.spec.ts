import { FormControl, FormGroup } from '@angular/forms'
import { describe, expect, it } from 'vitest'
import { CALENDAR_LIMITS } from '../calendar.constants'
import {
  calendarDescriptionValidator,
  calendarLocationValidator,
  calendarMeetingUrlValidator,
  calendarRangeValidator,
  calendarTitleValidator,
  isHttpUrl,
  normalizeMeetingUrl,
  validateCalendarRange
} from './calendar-validators.utils'

const errorsOf = (validator: (c: FormControl) => unknown, value: unknown) => validator(new FormControl(value))

describe('calendar validators', () => {
  describe('title', () => {
    it.each([null, undefined, '', '   ', '\t\n'])('should require a title when the value is %j', (value) => {
      expect(errorsOf(calendarTitleValidator, value)).toEqual({ required: true })
    })

    it('should accept 1 to 255 characters once trimmed', () => {
      expect(errorsOf(calendarTitleValidator, 'a')).toBeNull()
      expect(errorsOf(calendarTitleValidator, `  ${'a'.repeat(255)}  `)).toBeNull()
    })

    it('should reject more than 255 characters once trimmed', () => {
      expect(errorsOf(calendarTitleValidator, 'a'.repeat(256))).toEqual({ maxlength: { requiredLength: 255, actualLength: 256 } })
    })
  })

  describe('description and location', () => {
    it('should accept an empty description and up to 10000 characters', () => {
      expect(errorsOf(calendarDescriptionValidator, null)).toBeNull()
      expect(errorsOf(calendarDescriptionValidator, 'a'.repeat(CALENDAR_LIMITS.DESCRIPTION_MAX_LENGTH))).toBeNull()
    })

    it('should reject a description over 10000 characters', () => {
      expect(errorsOf(calendarDescriptionValidator, 'a'.repeat(10_001))).toEqual({ maxlength: { requiredLength: 10_000, actualLength: 10_001 } })
    })

    it('should accept an empty location and up to 255 characters, and reject more', () => {
      expect(errorsOf(calendarLocationValidator, '')).toBeNull()
      expect(errorsOf(calendarLocationValidator, 'a'.repeat(255))).toBeNull()
      expect(errorsOf(calendarLocationValidator, 'a'.repeat(256))).toEqual({ maxlength: { requiredLength: 255, actualLength: 256 } })
    })
  })

  describe('meeting url', () => {
    it.each([null, undefined, '', '   '])('should accept the empty value %j and normalize it to null', (value) => {
      expect(errorsOf(calendarMeetingUrlValidator, value)).toBeNull()
      expect(normalizeMeetingUrl(value)).toBeNull()
    })

    it('should trim a non empty value', () => {
      expect(normalizeMeetingUrl('  https://meet.example.com/room  ')).toBe('https://meet.example.com/room')
    })

    it.each(['http://example.com', 'https://example.com/room?id=1#x', 'HTTPS://example.com', 'http://192.168.0.10:8080/r'])(
      'should accept the http(s) url %s',
      (url) => {
        expect(errorsOf(calendarMeetingUrlValidator, url)).toBeNull()
      }
    )

    it.each(['example.com', 'ftp://example.com', 'javascript:alert(1)', 'mailto:a@b.c', 'https://', 'http:// spaced', '//example.com'])(
      'should reject the url %s',
      (url) => {
        expect(errorsOf(calendarMeetingUrlValidator, url)).toEqual({ url: true })
        expect(isHttpUrl(url)).toBe(false)
      }
    )

    // Cases of `httpUrlSchema` in backend/src/configuration/config.schema.spec.ts, plus intranet hosts
    it.each(['https://files.example.test/archive.zip', 'http://203.0.113.1/archive.zip', 'http://[2001:db8::1]/archive.zip'])(
      'should accept the url accepted by the API %s',
      (url) => {
        expect(isHttpUrl(url)).toBe(true)
      }
    )

    it.each([
      'not-a-url',
      'https://internal',
      'https://-example.test',
      'https://example-.test',
      'https://example..test',
      'https://.example.test',
      'https:///example.test',
      'https://example.test:0',
      'http://intranet/sala',
      'http://localhost/x',
      'https://example.com./room'
    ])('should reject the url rejected by the API %s', (url) => {
      expect(errorsOf(calendarMeetingUrlValidator, url)).toEqual({ url: true })
    })

    it('should accept 2084 characters and reject 2085', () => {
      const base = 'https://example.com/'
      expect(errorsOf(calendarMeetingUrlValidator, base + 'a'.repeat(2084 - base.length))).toBeNull()
      expect(errorsOf(calendarMeetingUrlValidator, base + 'a'.repeat(2085 - base.length))).toEqual({
        maxlength: { requiredLength: 2084, actualLength: 2085 }
      })
    })
  })

  describe('range', () => {
    const at = (day: number, hours = 0, minutes = 0) => new Date(2026, 2, day, hours, minutes)

    it('should accept an all-day event on a single day', () => {
      expect(validateCalendarRange({ allDay: true, start: at(10), end: at(10) })).toBeNull()
    })

    it('should ignore the time of the day for an all-day event', () => {
      expect(validateCalendarRange({ allDay: true, start: at(10, 18), end: at(10, 8) })).toBeNull()
    })

    it('should accept a multi-day all-day event and reject an end before the start', () => {
      expect(validateCalendarRange({ allDay: true, start: at(10), end: at(12) })).toBeNull()
      expect(validateCalendarRange({ allDay: true, start: at(10), end: at(9) })).toEqual({ calendarRange: true })
    })

    it('should require a timed event to end after it starts', () => {
      expect(validateCalendarRange({ allDay: false, start: at(10, 9), end: at(10, 9, 1) })).toBeNull()
      expect(validateCalendarRange({ allDay: false, start: at(10, 9), end: at(10, 9) })).toEqual({ calendarRange: true })
      expect(validateCalendarRange({ allDay: false, start: at(10, 9), end: at(10, 8) })).toEqual({ calendarRange: true })
    })

    it('should leave incomplete or invalid dates to the required validators', () => {
      expect(validateCalendarRange({ allDay: false, start: null, end: at(10) })).toBeNull()
      expect(validateCalendarRange({ allDay: false, start: at(10), end: new Date(NaN) })).toBeNull()
    })

    it('should work as a form group validator', () => {
      const form = new FormGroup(
        { allDay: new FormControl(false), start: new FormControl<Date | null>(at(10, 9)), end: new FormControl<Date | null>(at(10, 8)) },
        { validators: calendarRangeValidator((g) => g.value) }
      )
      expect(form.errors).toEqual({ calendarRange: true })
      form.patchValue({ end: at(10, 10) })
      expect(form.errors).toBeNull()
    })
  })
})
