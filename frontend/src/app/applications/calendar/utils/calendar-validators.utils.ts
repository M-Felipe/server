import type { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms'
import { CALENDAR_LIMITS } from '../calendar.constants'
import { dayKeyOfLocalDate } from './calendar-date.utils'

const asString = (value: unknown): string => (typeof value === 'string' ? value : '')

const maxLengthError = (actualLength: number, requiredLength: number): ValidationErrors => ({ maxlength: { requiredLength, actualLength } })

/* Trimmed title, 1..255 chars (same rule as the API) */
export const calendarTitleValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const length = asString(control.value).trim().length
  if (length < 1) return { required: true }
  return length > CALENDAR_LIMITS.TITLE_MAX_LENGTH ? maxLengthError(length, CALENDAR_LIMITS.TITLE_MAX_LENGTH) : null
}

export const calendarDescriptionValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const length = asString(control.value).length
  return length > CALENDAR_LIMITS.DESCRIPTION_MAX_LENGTH ? maxLengthError(length, CALENDAR_LIMITS.DESCRIPTION_MAX_LENGTH) : null
}

export const calendarLocationValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const length = asString(control.value).length
  return length > CALENDAR_LIMITS.LOCATION_MAX_LENGTH ? maxLengthError(length, CALENDAR_LIMITS.LOCATION_MAX_LENGTH) : null
}

/* An empty meeting URL is sent as `null`, otherwise it must be an http(s) URL of at most 2084 chars */
export function normalizeMeetingUrl(value: unknown): string | null {
  return asString(value).trim() || null
}

// Same rules as `httpUrlSchema` of the API (backend/src/configuration/config.schema.ts), which cannot be imported here
const HTTP_AUTHORITY = /^https?:\/\/([^/?#]+)/i
const DOMAIN_HOSTNAME = /^(?=.{1,253}$)([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/
// The URL parser rewrites every IPv4 notation to dotted decimal and only keeps brackets around a valid IPv6
const IP_HOSTNAME = /^((\d{1,3}\.){3}\d{1,3}|\[[\da-f:.]+\])$/i

/* An http(s) URL whose host is a domain with a TLD or an IP address (no `localhost`, no intranet name) */
export function isHttpUrl(value: string): boolean {
  if (!HTTP_AUTHORITY.test(value)) return false
  try {
    const { hostname, port } = new URL(value)
    return port !== '0' && (DOMAIN_HOSTNAME.test(hostname) || IP_HOSTNAME.test(hostname))
  } catch {
    return false
  }
}

export const calendarMeetingUrlValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const url = normalizeMeetingUrl(control.value)
  if (url === null) return null
  if (url.length > CALENDAR_LIMITS.MEETING_URL_MAX_LENGTH) return maxLengthError(url.length, CALENDAR_LIMITS.MEETING_URL_MAX_LENGTH)
  return isHttpUrl(url) ? null : { url: true }
}

export interface CalendarRangeInput {
  allDay: boolean
  // allDay: only the calendar day is compared; timed: the exact instants
  start: Date | null
  end: Date | null
}

export const CALENDAR_RANGE_ERROR = 'calendarRange' as const

/* allDay: same day accepted, end before start rejected. Timed: the end must be strictly after the start. Incomplete inputs are left to `required`. */
export function validateCalendarRange({ allDay, start, end }: CalendarRangeInput): ValidationErrors | null {
  if (!isValidDate(start) || !isValidDate(end)) return null
  const valid = allDay ? dayKeyOfLocalDate(end) >= dayKeyOfLocalDate(start) : end.getTime() > start.getTime()
  return valid ? null : { [CALENDAR_RANGE_ERROR]: true }
}

/* Form-group validator: `read` extracts the range from the group value, so it does not depend on the form layout */
export function calendarRangeValidator(read: (group: AbstractControl) => CalendarRangeInput): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => validateCalendarRange(read(group))
}

function isValidDate(value: Date | null): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime())
}
