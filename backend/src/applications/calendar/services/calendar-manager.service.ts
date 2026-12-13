import { ConflictException, HttpException, HttpStatus, Injectable } from '@nestjs/common'
import type { UserModel } from '../../users/models/user.model.js'
import { CALENDAR_BUSY_STATUS, CALENDAR_CONFLICT_WARNING, CALENDAR_SCOPE, type CalendarBusyStatus, PERSONAL_CALENDAR } from '../constants/calendar.js'
import type { CalendarConflictsDto, CreateCalendarEventDto, UpdateCalendarEventDto } from '../dto/calendar-event.dto.js'
import type { CalendarConflicts, CalendarEventProps, CalendarSource } from '../interfaces/calendar-event-props.interface.js'
import type { CalendarEvent } from '../schemas/calendar-event.interface.js'
import { addUTCDays, floorUTCDate } from '../utils/dates.js'
import { CalendarQueries } from './calendar-queries.service.js'

const EVENT_NOT_FOUND = 'Event not found'

@Injectable()
export class CalendarManager {
  constructor(private readonly calendarQueries: CalendarQueries) {}

  calendars(_user: UserModel): CalendarSource[] {
    return [PERSONAL_CALENDAR]
  }

  async list(user: UserModel, from: Date, to: Date): Promise<CalendarEventProps[]> {
    const events = await this.calendarQueries.listPersonal(user.id, from, to)
    return events.map((event) => this.toProps(event))
  }

  async get(user: UserModel, id: number): Promise<CalendarEventProps> {
    const event = await this.findOwnedEvent(user, id)
    return this.toProps(event)
  }

  async getConflicts(user: UserModel, dto: CalendarConflictsDto): Promise<CalendarConflicts> {
    const { startAt, endAt } = this.resolveRange(dto)
    const busyStatus = dto.busyStatus ?? this.defaultBusyStatus(dto.allDay)
    if (busyStatus === CALENDAR_BUSY_STATUS.FREE) {
      return { conflicts: [] }
    }
    return { conflicts: await this.calendarQueries.findPersonalConflicts(user.id, startAt, endAt, dto.excludeEventId) }
  }

  async create(user: UserModel, dto: CreateCalendarEventDto): Promise<CalendarEventProps> {
    const allDay = dto.allDay
    const { startAt, endAt } = this.resolveRange(dto)
    const busyStatus = dto.busyStatus ?? this.defaultBusyStatus(allDay)
    if (busyStatus === CALENDAR_BUSY_STATUS.BUSY && !dto.ignoreConflicts) {
      await this.assertNoConflicts(user, startAt, endAt)
    }
    const event = await this.calendarQueries.create({
      ownerId: user.id,
      calendarId: null,
      createdByUserId: user.id,
      updatedByUserId: user.id,
      title: dto.title,
      description: dto.description ?? null,
      location: dto.location ?? null,
      meetingUrl: dto.meetingUrl ?? null,
      startAt,
      endAt,
      allDay,
      busyStatus
    })
    return this.toProps(event)
  }

  async update(user: UserModel, id: number, dto: UpdateCalendarEventDto): Promise<CalendarEventProps> {
    const existing = await this.findOwnedEvent(user, id)
    const allDay = dto.allDay ?? existing.allDay
    const { startAt, endAt } = this.resolveUpdatedRange(existing, dto, allDay)
    this.assertValidRange(startAt, endAt)
    // Switching between timed and all-day reapplies the default of the new mode; otherwise the stored value is kept.
    const busyStatus = dto.busyStatus ?? (allDay === existing.allDay ? existing.busyStatus : this.defaultBusyStatus(allDay))
    // Only a change of the occupied slot is checked, so an accepted overlap does not block editing the other fields.
    const isSlotChanged =
      startAt.getTime() !== existing.startAt.getTime() ||
      endAt.getTime() !== existing.endAt.getTime() ||
      allDay !== existing.allDay ||
      busyStatus !== existing.busyStatus
    if (isSlotChanged && busyStatus === CALENDAR_BUSY_STATUS.BUSY && !dto.ignoreConflicts) {
      await this.assertNoConflicts(user, startAt, endAt, id)
    }
    const values: Partial<CalendarEvent> = {
      startAt,
      endAt,
      allDay,
      busyStatus,
      updatedByUserId: user.id,
      modifiedAt: new Date()
    }
    if (dto.title !== undefined) values.title = dto.title
    if (dto.description !== undefined) values.description = dto.description
    if (dto.location !== undefined) values.location = dto.location
    if (dto.meetingUrl !== undefined) values.meetingUrl = dto.meetingUrl
    const event = await this.calendarQueries.update(id, user.id, values)
    if (!event) {
      // The event was deleted between the lookup and the write (concurrent request).
      throw new HttpException(EVENT_NOT_FOUND, HttpStatus.NOT_FOUND)
    }
    return this.toProps(event)
  }

  async delete(user: UserModel, id: number): Promise<void> {
    await this.findOwnedEvent(user, id)
    if (!(await this.calendarQueries.delete(id, user.id))) {
      // The event was deleted between the lookup and the write (concurrent request).
      throw new HttpException(EVENT_NOT_FOUND, HttpStatus.NOT_FOUND)
    }
  }

  private async findOwnedEvent(user: UserModel, id: number): Promise<CalendarEvent> {
    /* Personal events are strictly private: administrators cannot read another user's event. */
    const event = await this.calendarQueries.findPersonalById(user.id, id)
    if (!event) {
      throw new HttpException(EVENT_NOT_FOUND, HttpStatus.NOT_FOUND)
    }
    return event
  }

  private resolveUpdatedRange(existing: CalendarEvent, dto: UpdateCalendarEventDto, allDay: boolean): { startAt: Date; endAt: Date } {
    if (!allDay) {
      return {
        startAt: dto.startAt ?? existing.startAt,
        endAt: dto.endAt ?? existing.endAt
      }
    }
    // Stored all-day bounds are already normalized: start is floored and end is the
    // exclusive next-day boundary. Normalize only a provided side, or an existing
    // timed bound being converted to all-day, so a stored bound is never shifted twice.
    const startAt = dto.startAt !== undefined ? floorUTCDate(dto.startAt) : existing.allDay ? existing.startAt : floorUTCDate(existing.startAt)
    const endAt =
      dto.endAt !== undefined
        ? addUTCDays(floorUTCDate(dto.endAt), 1)
        : existing.allDay
          ? existing.endAt
          : addUTCDays(floorUTCDate(existing.endAt), 1)
    return { startAt, endAt }
  }

  private normalizeAllDayRange(startAt: Date, endAt: Date): { startAt: Date; endAt: Date } {
    // Date contract: the client sends the all-day calendar dates as `YYYY-MM-DDT00:00:00.000Z` (UTC calendar date);
    // only the UTC day of each instant is kept. Another offset is converted to its UTC instant first, so it can shift the day.
    // Inclusive date interval: start is the first day at 00:00:00Z and end is the
    // following day at 00:00:00Z (exclusive). A single-day event ends on the next day.
    return { startAt: floorUTCDate(startAt), endAt: addUTCDays(floorUTCDate(endAt), 1) }
  }

  /* Final bounds of a new range: all-day dates are normalized, then the range is validated (400). */
  private resolveRange(dto: { startAt: Date; endAt: Date; allDay: boolean }): { startAt: Date; endAt: Date } {
    const range = dto.allDay ? this.normalizeAllDayRange(dto.startAt, dto.endAt) : { startAt: dto.startAt, endAt: dto.endAt }
    this.assertValidRange(range.startAt, range.endAt)
    return range
  }

  private defaultBusyStatus(allDay: boolean): CalendarBusyStatus {
    return allDay ? CALENDAR_BUSY_STATUS.FREE : CALENDAR_BUSY_STATUS.BUSY
  }

  /*
    Personal calendar policy: overlapping is a warning (409) that the client can override with `ignoreConflicts`.
    The check and the write are not atomic: two concurrent requests may both pass, which is acceptable for a warning.
    Known limitation: a busy all-day event covers its UTC day, not the day of the user's timezone.
  */
  private async assertNoConflicts(user: UserModel, startAt: Date, endAt: Date, excludeEventId?: number): Promise<void> {
    const conflicts = await this.calendarQueries.findPersonalConflicts(user.id, startAt, endAt, excludeEventId)
    if (conflicts.length > 0) {
      throw new ConflictException({ code: CALENDAR_CONFLICT_WARNING, conflicts })
    }
  }

  private assertValidRange(startAt: Date, endAt: Date): void {
    if (!(endAt.getTime() > startAt.getTime())) {
      throw new HttpException('endAt must be after startAt', HttpStatus.BAD_REQUEST)
    }
  }

  private toProps(event: CalendarEvent): CalendarEventProps {
    return {
      id: event.id,
      title: event.title,
      description: event.description,
      startAt: event.startAt,
      endAt: event.endAt,
      allDay: event.allDay,
      busyStatus: event.busyStatus,
      location: event.location,
      meetingUrl: event.meetingUrl,
      createdAt: event.createdAt,
      modifiedAt: event.modifiedAt,
      scope: CALENDAR_SCOPE.PERSONAL,
      canEdit: true,
      canDelete: true
    }
  }
}
