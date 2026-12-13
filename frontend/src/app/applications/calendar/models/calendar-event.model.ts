import { CALENDAR_BUSY_STATUS, MS_PER_DAY } from '../calendar.constants'
import type { CalendarBusyStatus, CalendarDayKey, CalendarEventDto, CalendarScope } from '../interfaces/calendar.interface'
import { dayKeyOfLocalDate, dayKeyOfUtcDate } from '../utils/calendar-date.utils'

export class CalendarEventModel {
  readonly id: number
  readonly title: string
  readonly description: string | null
  readonly startAt: Date
  readonly endAt: Date
  readonly allDay: boolean
  readonly busyStatus: CalendarBusyStatus
  readonly location: string | null
  readonly meetingUrl: string | null
  readonly createdAt: Date
  readonly modifiedAt: Date | null
  readonly scope: CalendarScope
  readonly canEdit: boolean
  readonly canDelete: boolean
  // Inclusive first and last day (`YYYY-MM-DD`)
  readonly startDayKey: CalendarDayKey
  readonly endDayKey: CalendarDayKey

  constructor(dto: CalendarEventDto) {
    this.id = dto.id
    this.title = dto.title
    this.description = dto.description ?? null
    this.startAt = new Date(dto.startAt)
    this.endAt = new Date(dto.endAt)
    this.allDay = dto.allDay
    this.busyStatus = dto.busyStatus ?? CALENDAR_BUSY_STATUS.BUSY
    this.location = dto.location ?? null
    this.meetingUrl = dto.meetingUrl ?? null
    this.createdAt = new Date(dto.createdAt)
    this.modifiedAt = dto.modifiedAt ? new Date(dto.modifiedAt) : null
    this.scope = dto.scope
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
