import { ConflictException, HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { USER_PERMISSION } from '../../users/constants/user.js'
import type { UserModel } from '../../users/models/user.model.js'
import {
  CALENDAR_BUSY_STATUS,
  CALENDAR_COLOR_DEFAULT,
  CALENDAR_CONFLICT_BLOCKED,
  CALENDAR_CONFLICT_POLICY,
  CALENDAR_CONFLICT_WARNING,
  CALENDAR_MAX_CONFLICT_RESULTS,
  CALENDAR_ROLE,
  CALENDAR_SCOPE,
  CALENDAR_TIMEZONE_DEFAULT,
  CALENDAR_WRITE_ROLES,
  type CalendarBusyStatus,
  type CalendarRole,
  calendarSourceKey,
  PERSONAL_CALENDAR
} from '../constants/calendar.js'
import { CALENDAR_ERROR, type CalendarErrorCode } from '../constants/errors.js'
import type { CalendarConflictsDto, CreateCalendarEventDto, ListCalendarEventsDto, UpdateCalendarEventDto } from '../dto/calendar-event.dto.js'
import type { UpdateCalendarPreferenceDto } from '../dto/calendar-preference.dto.js'
import type {
  CalendarConflict,
  CalendarConflicts,
  CalendarEventCreator,
  CalendarEventListItem,
  CalendarEventProps,
  CalendarEventSource,
  CalendarSource,
  MaskedCalendarEventProps
} from '../interfaces/calendar-event-props.interface.js'
import type { CalendarPreferenceProps } from '../interfaces/calendar-preference-props.interface.js'
import type { CalendarUserSource } from '../interfaces/calendar-props.interface.js'
import type { CalendarEvent } from '../schemas/calendar-event.interface.js'
import { addUTCDays, floorUTCDate, fromWallClock, toWallClock } from '../utils/dates.js'
import { preferenceFields } from '../utils/preferences.js'
import { CalendarMembersQueries } from './calendar-members-queries.service.js'
import { CalendarNotifications } from './calendar-notifications.service.js'
import {
  CalendarQueries,
  type CalendarConflictRow,
  type CalendarConflictTarget,
  type CalendarEventRow,
  type CalendarEventScope,
  type CalendarTransaction
} from './calendar-queries.service.js'

const EVENT_NOT_FOUND = 'Event not found'

const PERSONAL_SOURCE: CalendarEventSource = {
  calendarId: null,
  name: PERSONAL_CALENDAR.name,
  color: CALENDAR_COLOR_DEFAULT,
  role: null,
  enabled: true,
  timezone: null,
  conflictPolicy: CALENDAR_CONFLICT_POLICY.WARN
}

const isBlockSource = (source: CalendarEventSource): boolean => source.conflictPolicy === CALENDAR_CONFLICT_POLICY.BLOCK

/* The occupied slot of an event to check, once its all-day dates are normalized. */
interface ConflictSlot {
  startAt: Date
  endAt: Date
  allDay: boolean
  // timezone of the request
  timezone?: string
  excludeEventId?: number
}

/*
  Events of the personal calendar and of the collaborative ones.
  - A personal event is only known to its owner; guests and links have no personal calendar.
  - A collaborative event follows the member role. Administrators get no access to the content of a calendar
    they are not a member of; as members they can still read a disabled one, which nobody can write.
  - A free/busy member only gets the occupied slots: no content, and no access to a single event.
*/
@Injectable()
export class CalendarManager {
  constructor(
    private readonly calendarQueries: CalendarQueries,
    private readonly membersQueries: CalendarMembersQueries,
    private readonly notifications: CalendarNotifications
  ) {}

  async calendars(user: UserModel): Promise<CalendarSource[]> {
    if (!this.hasPersonalCalendar(user)) {
      return []
    }
    const preferences = await this.membersQueries.findPreferences(user.id)
    return [{ ...PERSONAL_CALENDAR, ...preferenceFields(preferences, null) }]
  }

  /* The personal calendar, then the enabled collaborative calendars the user is a member of. */
  async preferences(user: UserModel): Promise<CalendarPreferenceProps[]> {
    const [memberships, preferences] = await Promise.all([
      this.membersQueries.findCollaborativeSourcesForUser(user.id, false),
      this.membersQueries.findPreferences(user.id)
    ])
    const calendarIds: (number | null)[] = memberships.map((membership) => membership.id)
    if (this.hasPersonalCalendar(user)) {
      calendarIds.unshift(null)
    }
    return calendarIds.map((calendarId) => ({
      sourceKey: calendarSourceKey(calendarId),
      calendarId,
      ...preferenceFields(preferences, calendarId)
    }))
  }

  async updatePreference(user: UserModel, dto: UpdateCalendarPreferenceDto): Promise<CalendarPreferenceProps> {
    const { sourceKey, ...values } = dto
    const calendarId = sourceKey === PERSONAL_CALENDAR.id ? null : Number(sourceKey.slice('cal:'.length))
    if (calendarId === null) {
      this.assertPersonalCalendar(user)
    } else {
      const source = await this.findCalendarSource(user, calendarId)
      if (!source) {
        this.failCalendarNotFound()
      }
      if (!source.enabled) {
        this.fail(CALENDAR_ERROR.CALENDAR_DISABLED, HttpStatus.FORBIDDEN, 'The preferences of a disabled calendar cannot be changed')
      }
    }
    await this.membersQueries.upsertPreference(user.id, calendarId, values)
    const preferences = await this.membersQueries.findPreferences(user.id)
    if (!preferences.some((preference) => preference.sourceKey === sourceKey)) {
      // The calendar was deleted between the write and the read (concurrent request).
      this.fail(CALENDAR_ERROR.PREFERENCE_NOT_FOUND, HttpStatus.NOT_FOUND, 'Preference not found')
    }
    return { sourceKey, calendarId, ...preferenceFields(preferences, calendarId) }
  }

  async list(user: UserModel, from: Date, to: Date, requested?: ListCalendarEventsDto['calendarIds']): Promise<CalendarEventListItem[]> {
    const sources = await this.findListSources(user, requested ?? [PERSONAL_CALENDAR.id])
    const calendarIds = [...sources.keys()].filter((id) => id !== null)
    const events = await this.calendarQueries.listInRange(sources.has(null) ? user.id : null, calendarIds, from, to)
    return events.map((event) => {
      const source = sources.get(event.calendarId)!
      return source.role === CALENDAR_ROLE.FREE_BUSY ? this.toMaskedProps(event, source) : this.toProps(user, event, source)
    })
  }

  async get(user: UserModel, id: number): Promise<CalendarEventProps> {
    const { event, source } = await this.findEvent(user, id)
    return this.toProps(user, event, source)
  }

  async getConflicts(user: UserModel, dto: CalendarConflictsDto): Promise<CalendarConflicts> {
    const destination = await this.findWritableSource(user, dto.calendarId ?? null)
    const { startAt, endAt } = this.resolveRange(dto)
    const busyStatus = dto.busyStatus ?? this.defaultBusyStatus(dto.allDay)
    if (busyStatus === CALENDAR_BUSY_STATUS.FREE) {
      return { blocking: false, conflicts: [] }
    }
    const { allDay, timezone, excludeEventId } = dto
    const sources = await this.findConflictSources(user, destination)
    return this.findConflicts(user, destination, sources, { startAt, endAt, allDay, timezone, excludeEventId })
  }

  async create(user: UserModel, dto: CreateCalendarEventDto): Promise<CalendarEventProps> {
    const source = await this.findWritableSource(user, dto.calendarId ?? null)
    const allDay = dto.allDay
    const { startAt, endAt } = this.resolveRange(dto)
    const busyStatus = dto.busyStatus ?? this.defaultBusyStatus(allDay)
    const values = {
      ownerId: source.calendarId === null ? user.id : null,
      calendarId: source.calendarId,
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
    }
    const write = (tx?: CalendarTransaction) => this.calendarQueries.create(values, tx)
    const event =
      busyStatus === CALENDAR_BUSY_STATUS.BUSY
        ? await this.writeWithoutConflicts(user, source, { startAt, endAt, allDay, timezone: dto.timezone }, dto.ignoreConflicts, write)
        : await write()
    await this.notifications.eventChanged(user, 'calendar_event_created', source, event, dto.notifyMembers)
    return this.toProps(user, event, source)
  }

  async update(user: UserModel, id: number, dto: UpdateCalendarEventDto): Promise<CalendarEventProps> {
    const { event: existing, source } = await this.findEvent(user, id)
    this.assertCanModify(user, existing, source)
    if (dto.calendarId !== undefined && dto.calendarId !== existing.calendarId) {
      this.fail(CALENDAR_ERROR.MOVE_NOT_ALLOWED, HttpStatus.BAD_REQUEST, 'An event cannot be moved to another calendar')
    }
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
    const values: Partial<CalendarEvent> = {
      updatedByUserId: user.id,
      modifiedAt: new Date()
    }
    // An unchanged slot is not written back: it may have been moved meanwhile, and its old place taken.
    if (isSlotChanged) Object.assign(values, { startAt, endAt, allDay, busyStatus })
    if (dto.title !== undefined) values.title = dto.title
    if (dto.description !== undefined) values.description = dto.description
    if (dto.location !== undefined) values.location = dto.location
    if (dto.meetingUrl !== undefined) values.meetingUrl = dto.meetingUrl
    const write = (tx?: CalendarTransaction) => this.calendarQueries.update(id, this.toScope(user, source), values, tx)
    const slot = { startAt, endAt, allDay, timezone: dto.timezone, excludeEventId: id }
    const event =
      isSlotChanged && busyStatus === CALENDAR_BUSY_STATUS.BUSY
        ? await this.writeWithoutConflicts(user, source, slot, dto.ignoreConflicts, write)
        : await write()
    if (!event) {
      // The event was deleted between the lookup and the write (concurrent request).
      throw new HttpException(EVENT_NOT_FOUND, HttpStatus.NOT_FOUND)
    }
    // A cosmetic change is only notified on request.
    if (dto.notifyMembers || this.isMaterialChange(existing, event)) {
      await this.notifications.eventChanged(user, 'calendar_event_updated', source, event, dto.notifyMembers)
    }
    return this.toProps(user, event, source)
  }

  async delete(user: UserModel, id: number, notifyMembers?: boolean): Promise<void> {
    const { event, source } = await this.findEvent(user, id)
    this.assertCanModify(user, event, source)
    if (!(await this.calendarQueries.delete(id, this.toScope(user, source)))) {
      // The event was deleted between the lookup and the write (concurrent request).
      throw new HttpException(EVENT_NOT_FOUND, HttpStatus.NOT_FOUND)
    }
    await this.notifications.eventChanged(user, 'calendar_event_deleted', source, event, notifyMembers)
  }

  /* What a member needs to know about: what the event is, when and where. */
  private isMaterialChange(before: CalendarEvent, after: CalendarEvent): boolean {
    return (
      before.title !== after.title ||
      before.startAt.getTime() !== after.startAt.getTime() ||
      before.endAt.getTime() !== after.endAt.getTime() ||
      before.allDay !== after.allDay ||
      (before.location || null) !== (after.location || null) ||
      (before.meetingUrl || null) !== (after.meetingUrl || null)
    )
  }

  /* A single event the user can read. 404 otherwise, so that its existence is not disclosed. */
  private async findEvent(user: UserModel, id: number): Promise<{ event: CalendarEventRow; source: CalendarEventSource }> {
    const event = await this.calendarQueries.findById(id)
    if (event) {
      if (event.calendarId === null) {
        /* Personal events are strictly private: administrators cannot read another user's event. */
        if (event.ownerId === user.id && this.hasPersonalCalendar(user)) {
          return { event, source: PERSONAL_SOURCE }
        }
      } else {
        const source = await this.findCalendarSource(user, event.calendarId)
        if (source && source.role !== CALENDAR_ROLE.FREE_BUSY) {
          return { event, source }
        }
      }
    }
    throw new HttpException(EVENT_NOT_FOUND, HttpStatus.NOT_FOUND)
  }

  /* undefined for an unknown calendar, a calendar the user is not a member of, or a disabled one they cannot see:
     all answered by the same 404, so that the existence of a calendar is not disclosed. */
  private async findCalendarSource(user: UserModel, calendarId: number): Promise<(CalendarEventSource & { role: CalendarRole }) | undefined> {
    const calendar = await this.membersQueries.findCalendarById(calendarId)
    if (!calendar || (!calendar.enabled && !user.isAdmin)) {
      return undefined
    }
    const role = await this.membersQueries.findMemberRole(user.id, calendarId, user.isAdmin)
    if (role === null) {
      return undefined
    }
    const { name, color, enabled, timezone, conflictPolicy } = calendar
    return { calendarId, name, color, role, enabled, timezone, conflictPolicy }
  }

  /*
    The sources of a listing: 404 for an unknown calendar or one the user is not a member of.
    A manager is listed their disabled calendars, to enable them again: requesting one gives no event, not an error
    that would fail the whole listing.
  */
  private async findListSources(
    user: UserModel,
    requested: NonNullable<ListCalendarEventsDto['calendarIds']>
  ): Promise<Map<number | null, CalendarEventSource>> {
    const sources = new Map<number | null, CalendarEventSource>()
    const calendarIds = new Set<number>()
    for (const source of requested) {
      if (source === PERSONAL_CALENDAR.id) {
        this.assertPersonalCalendar(user)
        sources.set(null, PERSONAL_SOURCE)
      } else {
        calendarIds.add(source)
      }
    }
    if (!calendarIds.size) {
      return sources
    }
    // One query for all the memberships of the user, instead of one lookup per requested calendar.
    const memberships = await this.membersQueries.findCollaborativeSourcesForUser(user.id, true)
    for (const calendarId of calendarIds) {
      const membership = memberships.find((m) => m.id === calendarId)
      if (!membership || (!membership.enabled && !user.isAdmin && membership.role !== CALENDAR_ROLE.MANAGER)) {
        this.failCalendarNotFound()
      }
      // Only an administrator member reads the events of a disabled calendar.
      if (membership.enabled || user.isAdmin) {
        sources.set(calendarId, this.toEventSource(membership))
      }
    }
    return sources
  }

  private toEventSource(membership: CalendarUserSource): CalendarEventSource {
    const { id, name, color, role, enabled, timezone, conflictPolicy } = membership
    return { calendarId: id, name, color, role, enabled, timezone, conflictPolicy }
  }

  /* The calendar in which the user wants to create an event. */
  private async findWritableSource(user: UserModel, calendarId: number | null): Promise<CalendarEventSource> {
    if (calendarId === null) {
      this.assertPersonalCalendar(user)
      return PERSONAL_SOURCE
    }
    const source = await this.findCalendarSource(user, calendarId)
    if (!source) {
      this.failCalendarNotFound()
    }
    if (!CALENDAR_WRITE_ROLES.includes(source.role)) {
      this.failForbidden()
    }
    this.assertEnabled(source)
    return source
  }

  /* Editing and deleting follow the same rule. The personal events reaching this point are owned by the user. */
  private canModify(user: UserModel, event: CalendarEvent, source: CalendarEventSource): boolean {
    if (source.calendarId === null) {
      return true
    }
    if (!source.enabled || source.role === null || !CALENDAR_WRITE_ROLES.includes(source.role)) {
      return false
    }
    // Events of someone else (or of a deleted account) need the manager role or the calendar_edit_all permission.
    return event.createdByUserId === user.id || source.role === CALENDAR_ROLE.MANAGER || user.havePermission(USER_PERMISSION.CALENDAR_EDIT_ALL)
  }

  private assertCanModify(user: UserModel, event: CalendarEvent, source: CalendarEventSource): void {
    this.assertEnabled(source)
    if (!this.canModify(user, event, source)) {
      this.failForbidden()
    }
  }

  private assertEnabled(source: CalendarEventSource): void {
    if (!source.enabled) {
      this.fail(CALENDAR_ERROR.CALENDAR_DISABLED, HttpStatus.FORBIDDEN, 'The events of a disabled calendar cannot be changed')
    }
  }

  private hasPersonalCalendar(user: UserModel): boolean {
    return !user.isGuest && !user.isLink
  }

  private assertPersonalCalendar(user: UserModel): void {
    if (!this.hasPersonalCalendar(user)) {
      this.failForbidden()
    }
  }

  private toScope(user: UserModel, source: CalendarEventSource): CalendarEventScope {
    return source.calendarId === null ? { ownerId: user.id } : { calendarId: source.calendarId }
  }

  private failCalendarNotFound(): never {
    this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
  }

  private failForbidden(): never {
    this.fail(CALENDAR_ERROR.FORBIDDEN, HttpStatus.FORBIDDEN, 'You are not allowed to do this action')
  }

  private fail(code: CalendarErrorCode, status: HttpStatus, message: string): never {
    throw new HttpException({ code, message }, status)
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
    The calendars compared with an event: its destination, always, then the personal calendar of the user and the
    enabled collaborative calendars they are a member of, unless excluded by their `includeInConflictCheck` preference.
  */
  private async findConflictSources(user: UserModel, destination: CalendarEventSource): Promise<CalendarEventSource[]> {
    const [memberships, preferences] = await Promise.all([
      this.membersQueries.findCollaborativeSourcesForUser(user.id, false),
      this.membersQueries.findPreferences(user.id)
    ])
    const others = memberships.map((membership) => this.toEventSource(membership))
    if (this.hasPersonalCalendar(user)) {
      others.unshift(PERSONAL_SOURCE)
    }
    return [
      destination,
      ...others.filter(
        (source) => source.calendarId !== destination.calendarId && preferenceFields(preferences, source.calendarId).includeInConflictCheck
      )
    ]
  }

  /*
    All-day events are civil days: compared with a timed one, they cover those days in the timezone of their calendar
    (the timezone of the request for the personal one, else that of the destination, else UTC).
    Two all-day events compare their days as they are.
  */
  private async findConflicts(
    user: UserModel,
    destination: CalendarEventSource,
    sources: CalendarEventSource[],
    slot: ConflictSlot,
    tx?: CalendarTransaction
  ): Promise<CalendarConflicts> {
    const requestTimezone = slot.timezone ?? destination.timezone ?? CALENDAR_TIMEZONE_DEFAULT
    const toTarget = (source: CalendarEventSource): CalendarConflictTarget => {
      const scope = this.toScope(user, source)
      const { startAt, endAt } = slot
      if (slot.allDay) {
        const zone = destination.timezone ?? requestTimezone
        return { ...scope, from: fromWallClock(startAt, zone), to: fromWallClock(endAt, zone), dayFrom: startAt, dayTo: endAt }
      }
      const zone = source.timezone ?? requestTimezone
      return { ...scope, from: startAt, to: endAt, dayFrom: toWallClock(startAt, zone), dayTo: toWallClock(endAt, zone) }
    }
    // Queried apart so that the cap on the results can never hide a blocking conflict.
    const [blocking, warnings] = await Promise.all(
      [sources.filter(isBlockSource), sources.filter((source) => !isBlockSource(source))].map((group) =>
        this.calendarQueries.findConflicts(group.map(toTarget), slot.excludeEventId, tx)
      )
    )
    const byCalendarId = new Map(sources.map((source) => [source.calendarId, source]))
    return {
      blocking: blocking.length > 0,
      conflicts: [...blocking, ...warnings]
        .slice(0, CALENDAR_MAX_CONFLICT_RESULTS)
        .map((row) => this.toConflict(row, byCalendarId.get(row.calendarId)!))
    }
  }

  /*
    Writes a busy event once its conflicts are accepted: a blocking one (409) is always refused, the others are a warning
    that `ignoreConflicts` overrides. When a `block` calendar takes part in the check, the check and the write share a
    transaction holding its row, so that concurrent writes cannot both pass. Otherwise they are not atomic, which is
    acceptable for a warning. The calendars to compare are read before: the transaction only uses its own connection.
  */
  private async writeWithoutConflicts<T>(
    user: UserModel,
    destination: CalendarEventSource,
    slot: ConflictSlot,
    ignoreConflicts: boolean | undefined,
    write: (tx?: CalendarTransaction) => Promise<T>
  ): Promise<T> {
    const sources = await this.findConflictSources(user, destination)
    const checkAndWrite = async (tx?: CalendarTransaction): Promise<T> => {
      const { blocking, conflicts } = await this.findConflicts(user, destination, sources, slot, tx)
      if (blocking) {
        throw new ConflictException({ code: CALENDAR_CONFLICT_BLOCKED, conflicts })
      }
      if (conflicts.length > 0 && !ignoreConflicts) {
        throw new ConflictException({ code: CALENDAR_CONFLICT_WARNING, conflicts })
      }
      return write(tx)
    }
    // The personal calendar has no policy, so only collaborative calendars are locked.
    const blockIds = sources.filter(isBlockSource).map((source) => source.calendarId!)
    return blockIds.length ? this.calendarQueries.withLockedCalendars(blockIds, checkAndWrite) : checkAndWrite()
  }

  private toConflict(row: CalendarConflictRow, source: CalendarEventSource): CalendarConflict {
    const masked = source.role === CALENDAR_ROLE.FREE_BUSY
    return {
      id: row.id,
      calendarId: source.calendarId,
      calendarName: source.name,
      calendarColor: source.color,
      startAt: row.startAt,
      endAt: row.endAt,
      allDay: row.allDay,
      busyStatus: row.busyStatus,
      masked,
      ...(masked ? {} : { title: row.title })
    }
  }

  private assertValidRange(startAt: Date, endAt: Date): void {
    if (!(endAt.getTime() > startAt.getTime())) {
      throw new HttpException('endAt must be after startAt', HttpStatus.BAD_REQUEST)
    }
  }

  private toProps(user: UserModel, event: CalendarEventRow, source: CalendarEventSource): CalendarEventProps {
    const canModify = this.canModify(user, event, source)
    return {
      id: event.id,
      calendarId: source.calendarId,
      calendarName: source.name,
      calendarColor: source.color,
      role: source.role,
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
      createdBy: source.calendarId === null ? null : this.toCreator(event),
      scope: source.calendarId === null ? CALENDAR_SCOPE.PERSONAL : CALENDAR_SCOPE.COLLABORATIVE,
      canEdit: canModify,
      canDelete: canModify,
      masked: false
    }
  }

  /* Explicit list of fields: nothing of the content of the event must be added here. */
  private toMaskedProps(event: CalendarEventRow, source: CalendarEventSource): MaskedCalendarEventProps {
    return {
      id: event.id,
      calendarId: source.calendarId,
      calendarName: source.name,
      calendarColor: source.color,
      startAt: event.startAt,
      endAt: event.endAt,
      allDay: event.allDay,
      busyStatus: event.busyStatus,
      masked: true,
      canEdit: false,
      canDelete: false
    }
  }

  private toCreator(event: CalendarEventRow): CalendarEventCreator | null {
    if (event.createdByUserId === null || event.creatorLogin === null) {
      return null
    }
    return {
      id: event.createdByUserId,
      login: event.creatorLogin,
      fullName: `${event.creatorFirstName || ''} ${event.creatorLastName || ''}`.trim()
    }
  }
}
