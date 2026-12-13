import { CALENDAR_BUSY_STATUS, CALENDAR_COLOR_DEFAULT, CALENDAR_ROLE, CALENDAR_SCOPE, MS_PER_DAY } from '../calendar.constants'
import type {
  CalendarBusyStatus,
  CalendarDayKey,
  CalendarEventCreator,
  CalendarEventListItemDto,
  CalendarRole,
  CalendarScope
} from '../interfaces/calendar.interface'
import { dayKeyOfLocalDate, dayKeyOfUtcDate } from '../utils/calendar-date.utils'

export class CalendarEventModel {
  readonly id: number
  // null: the personal calendar
  readonly calendarId: number | null
  readonly calendarName: string
  readonly calendarColor: string
  readonly role: CalendarRole | null
  // Free/busy slot of a collaborative calendar: no content at all, the title is empty
  readonly masked: boolean
  // null for a personal or masked event, or when the author account no longer exists
  readonly createdBy: CalendarEventCreator | null
  readonly title: string
  readonly description: string | null
  readonly startAt: Date
  readonly endAt: Date
  readonly allDay: boolean
  readonly busyStatus: CalendarBusyStatus
  readonly location: string | null
  readonly meetingUrl: string | null
  // null for a masked event
  readonly createdAt: Date | null
  readonly modifiedAt: Date | null
  readonly scope: CalendarScope
  readonly canEdit: boolean
  readonly canDelete: boolean
  // Inclusive first and last day (`YYYY-MM-DD`)
  readonly startDayKey: CalendarDayKey
  readonly endDayKey: CalendarDayKey

  constructor(dto: CalendarEventListItemDto) {
    this.id = dto.id
    this.calendarId = dto.calendarId ?? null
    this.calendarName = dto.calendarName
    this.calendarColor = dto.calendarColor ?? CALENDAR_COLOR_DEFAULT
    this.masked = dto.masked ?? false
    this.startAt = new Date(dto.startAt)
    this.endAt = new Date(dto.endAt)
    this.allDay = dto.allDay
    this.busyStatus = dto.busyStatus ?? CALENDAR_BUSY_STATUS.BUSY
    // The content is only read from a full event: whatever a masked one carries is ignored
    if (dto.masked === true) {
      // Only a free/busy member gets masked events, and only collaborative calendars have members
      this.role = CALENDAR_ROLE.FREE_BUSY
      this.scope = CALENDAR_SCOPE.COLLABORATIVE
      this.createdBy = null
      this.title = ''
      this.description = null
      this.location = null
      this.meetingUrl = null
      this.createdAt = null
      this.modifiedAt = null
    } else {
      this.role = dto.role ?? null
      this.scope = dto.scope
      this.createdBy = dto.createdBy ?? null
      this.title = dto.title
      this.description = dto.description ?? null
      this.location = dto.location ?? null
      this.meetingUrl = dto.meetingUrl ?? null
      this.createdAt = new Date(dto.createdAt)
      this.modifiedAt = dto.modifiedAt ? new Date(dto.modifiedAt) : null
    }
    this.canEdit = dto.canEdit
    this.canDelete = dto.canDelete

    if (dto.allDay) {
      // Stored as UTC calendar dates, end exclusive (start + n days): read the UTC date, never the local one
      this.startDayKey = dayKeyOfUtcDate(this.startAt)
      const lastDayKey = dayKeyOfUtcDate(new Date(this.endAt.getTime() - MS_PER_DAY))
      this.endDayKey = lastDayKey < this.startDayKey ? this.startDayKey : lastDayKey
    } else {
      // Local days; the end instant is exclusive so an event ending at 00:00 does not leak into the next day
      this.startDayKey = dayKeyOfLocalDate(this.startAt)
      const lastDayKey = dayKeyOfLocalDate(new Date(Math.max(this.endAt.getTime() - 1, this.startAt.getTime())))
      this.endDayKey = lastDayKey < this.startDayKey ? this.startDayKey : lastDayKey
    }
  }

  get isMultiDay(): boolean {
    return this.startDayKey !== this.endDayKey
  }

  spansDay(dayKey: CalendarDayKey): boolean {
    return this.startDayKey <= dayKey && dayKey <= this.endDayKey
  }
}
