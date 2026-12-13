import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common'
import { SpacesQueries } from '../../spaces/services/spaces-queries.service.js'
import { USER_PERMISSION, USER_ROLE } from '../../users/constants/user.js'
import type { UserModel } from '../../users/models/user.model.js'
import { UsersQueries } from '../../users/services/users-queries.service.js'
import {
  CALENDAR_MAX_DISABLED_DAYS,
  CALENDAR_ROLE,
  CALENDAR_ROLE_LABELS,
  CALENDAR_SCOPE,
  CALENDAR_WRITE_ROLES,
  type CalendarRole,
  calendarSourceKey
} from '../constants/calendar.js'
import { CALENDAR_ERROR, type CalendarErrorCode } from '../constants/errors.js'
import type { CreateCalendarDto, UpdateCalendarDto } from '../dto/calendar.dto.js'
import type { CalendarDetails, CalendarMemberInput, CalendarSourceProps, CalendarUserSource } from '../interfaces/calendar-props.interface.js'
import type { Calendar, CalendarUserPreference } from '../schemas/calendar.interface.js'
import { MS_PER_DAY } from '../utils/dates.js'
import { preferenceFields } from '../utils/preferences.js'
import { CalendarMembersQueries, type UpdateCalendarValues } from './calendar-members-queries.service.js'
import { CalendarNotifications } from './calendar-notifications.service.js'

/*
  Management of the collaborative calendars.
  - A non member gets a 404, so the existence of a calendar is not disclosed.
  - A disabled calendar is hidden (404), except from its managers who can restore or delete it.
  - Administrators can read and manage every calendar, members or not. This is also how a calendar left
    without any active manager (account deleted or disabled) is recovered: an administrator updates its members.
*/
@Injectable()
export class CalendarCollaborativeManager {
  private readonly logger = new Logger(CalendarCollaborativeManager.name)

  constructor(
    private readonly membersQueries: CalendarMembersQueries,
    private readonly usersQueries: UsersQueries,
    private readonly spacesQueries: SpacesQueries,
    private readonly notifications: CalendarNotifications
  ) {}

  /* A disabled calendar is only listed to those who can enable it again. */
  async listCollaborative(user: UserModel): Promise<CalendarSourceProps[]> {
    const [sources, preferences] = await Promise.all([
      this.membersQueries.findCollaborativeSourcesForUser(user.id, true),
      this.membersQueries.findPreferences(user.id)
    ])
    return sources
      .filter((source) => source.enabled || user.isAdmin || source.role === CALENDAR_ROLE.MANAGER)
      .map((source) => this.toSource(user, source, preferences))
  }

  async get(user: UserModel, id: number): Promise<CalendarDetails> {
    const { calendar, role } = await this.findCalendar(user, id)
    if (!user.isAdmin) {
      if (!calendar.enabled && role !== CALENDAR_ROLE.MANAGER) {
        this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
      }
      // The free/busy role only gives the metadata listed with the sources.
      if (role === CALENDAR_ROLE.FREE_BUSY) {
        this.fail(CALENDAR_ERROR.FORBIDDEN, HttpStatus.FORBIDDEN, 'You are not allowed to do this action')
      }
    }
    return this.toDetails(user, calendar, role)
  }

  /* The CALENDAR_ADMIN permission and the user role are checked by the controller, whose method permission replaces
     the class one: the CALENDAR permission, without which the creator could not use the calendar, is checked here. */
  async create(user: UserModel, dto: CreateCalendarDto): Promise<CalendarDetails> {
    if (!user.havePermission(USER_PERMISSION.CALENDAR)) {
      this.fail(CALENDAR_ERROR.FORBIDDEN, HttpStatus.FORBIDDEN, 'You are not allowed to do this action')
    }
    await this.assertAllowedMembers(user, dto.members, this.managerIds(dto.members))
    if (dto.spaceId !== undefined) {
      await this.assertLinkableSpace(user, dto.spaceId)
    }
    const result = await this.withSpaceLink(dto.spaceId, () =>
      this.membersQueries.createCalendar(
        {
          name: dto.name,
          description: dto.description ?? null,
          color: dto.color,
          timezone: dto.timezone,
          conflictPolicy: dto.conflictPolicy,
          spaceId: dto.spaceId ?? null,
          createdByUserId: user.id,
          updatedByUserId: user.id
        },
        dto.members
      )
    )
    if (result.status === 'no_manager') {
      this.failWithoutManager()
    }
    this.logger.log({ tag: this.create.name, msg: `calendar (${result.id}) was created by user (${user.id})` })
    await this.notifications.membersChanged(user, { id: result.id, name: dto.name }, [])
    const role = await this.membersQueries.findMemberRole(user.id, result.id, true)
    return this.toDetails(user, await this.getCreatedOrUpdated(result.id), role)
  }

  /* Returns null if the user can no longer read the calendar after their own change. */
  async update(user: UserModel, id: number, dto: UpdateCalendarDto): Promise<CalendarDetails | null> {
    const calendar = await this.findManageableCalendar(user, id)
    const values: UpdateCalendarValues = { updatedByUserId: user.id, modifiedAt: new Date() }
    if (dto.name !== undefined) values.name = dto.name
    if (dto.description !== undefined) values.description = dto.description
    if (dto.color !== undefined) values.color = dto.color
    if (dto.timezone !== undefined) values.timezone = dto.timezone
    if (dto.conflictPolicy !== undefined) values.conflictPolicy = dto.conflictPolicy
    if (dto.spaceId !== undefined && dto.spaceId !== calendar.spaceId) {
      if (dto.spaceId !== null) {
        await this.assertLinkableSpace(user, dto.spaceId)
      }
      values.spaceId = dto.spaceId
    }
    // Only a change of state sets the date: disabling again does not restart the retention period.
    if (dto.enabled !== undefined && dto.enabled !== calendar.enabled) {
      values.enabled = dto.enabled
      values.disabledAt = dto.enabled ? null : new Date()
    }

    const { members } = dto
    // Read before the write: the previous accesses cannot be rebuilt afterwards.
    const recipients = members || values.enabled === false ? await this.notifications.recipients(id) : []
    if (members) {
      // Only what the change grants is checked: a stored member stays even if the actor could not add them.
      const current = await this.membersQueries.findMembers(id)
      const added = members.filter((m) => !current.some((c) => (m.userId !== undefined ? c.userId === m.userId : c.groupId === m.groupId)))
      const promoted = this.managerIds(members).filter((userId) => !current.some((c) => c.userId === userId && c.role === CALENDAR_ROLE.MANAGER))
      await this.assertAllowedMembers(user, added, promoted)
      const result = await this.withSpaceLink(values.spaceId, () => this.membersQueries.replaceMembers(id, members, user.id, values))
      if (result.status === 'not_found') {
        this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
      }
      if (result.status === 'no_manager') {
        this.failWithoutManager()
      }
    } else if (!(await this.withSpaceLink(values.spaceId, () => this.membersQueries.updateCalendar(id, values)))) {
      this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
    }

    const notified = { id, name: values.name ?? calendar.name }
    // Disabling is how a calendar is deleted; the members of a disabled calendar have no access to be told about.
    if (values.enabled === false) {
      await this.notifications.calendarDeleted(user, notified, recipients)
    } else if (members && (values.enabled ?? calendar.enabled)) {
      await this.notifications.membersChanged(user, notified, recipients)
    }

    const role = await this.membersQueries.findMemberRole(user.id, id, true)
    if (!user.isAdmin && (role === null || role === CALENDAR_ROLE.FREE_BUSY)) {
      return null
    }
    return this.toDetails(user, await this.getCreatedOrUpdated(id), role)
  }

  /* Managers disable the calendar, which is permanently deleted after the retention period.
     Only an administrator can delete it now: `deleteNow` is ignored for the others, as for the spaces. */
  async delete(user: UserModel, id: number, deleteNow = false): Promise<void> {
    const calendar = await this.findManageableCalendar(user, id)
    // The members of a disabled calendar were already told. They are read first: a permanent deletion removes them.
    const recipients = calendar.enabled ? await this.notifications.recipients(id) : []
    if (deleteNow && user.isAdmin) {
      if (!(await this.membersQueries.deleteNow(id))) {
        this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
      }
      this.logger.log({ tag: this.delete.name, msg: `calendar (${id}) was deleted by user (${user.id})` })
      await this.notifications.calendarDeleted(user, calendar, recipients)
    } else if (await this.membersQueries.disableCalendar(id, user.id)) {
      this.logger.log({ tag: this.delete.name, msg: `calendar (${id}) was disabled by user (${user.id})` })
      await this.notifications.calendarDeleted(user, calendar, recipients)
    }
  }

  /* Removes the direct membership of the user; a membership inherited from a group cannot be left. */
  async leave(user: UserModel, id: number): Promise<void> {
    const { calendar, role } = await this.findCalendar(user, id)
    if (role === null) {
      this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
    }
    if (!calendar.enabled) {
      this.fail(CALENDAR_ERROR.CALENDAR_DISABLED, HttpStatus.BAD_REQUEST, 'A disabled calendar cannot be left')
    }
    const status = await this.membersQueries.leave(user.id, id)
    if (status === 'not_member') {
      this.fail(CALENDAR_ERROR.INVALID_MEMBER, HttpStatus.BAD_REQUEST, 'You are only a member of this calendar through a group')
    }
    if (status === 'no_manager') {
      this.failWithoutManager()
    }
  }

  async deleteExpiredCalendars(): Promise<void> {
    const disabledBefore = new Date(Date.now() - CALENDAR_MAX_DISABLED_DAYS * MS_PER_DAY)
    const deleted = await this.membersQueries.deleteExpired(disabledBefore)
    if (deleted) {
      this.logger.log({ tag: this.deleteExpiredCalendars.name, msg: `${deleted} expired calendar(s) deleted` })
    }
  }

  /* 404 if the calendar is unknown, or if the user is neither a member nor an administrator. */
  private async findCalendar(user: UserModel, id: number): Promise<{ calendar: Calendar; role: CalendarRole | null }> {
    const calendar = await this.membersQueries.findCalendarById(id)
    const role = calendar ? await this.membersQueries.findMemberRole(user.id, id, true) : null
    if (!calendar || (role === null && !user.isAdmin)) {
      this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
    }
    return { calendar, role }
  }

  private async findManageableCalendar(user: UserModel, id: number): Promise<Calendar> {
    const { calendar, role } = await this.findCalendar(user, id)
    if (!user.isAdmin && role !== CALENDAR_ROLE.MANAGER) {
      if (!calendar.enabled) {
        this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
      }
      this.fail(CALENDAR_ERROR.FORBIDDEN, HttpStatus.FORBIDDEN, 'You are not allowed to do this action')
    }
    return calendar
  }

  private async getCreatedOrUpdated(id: number): Promise<Calendar> {
    const calendar = await this.membersQueries.findCalendarById(id)
    if (!calendar) {
      this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Calendar not found')
    }
    return calendar
  }

  private managerIds(members: CalendarMemberInput[]): number[] {
    return members.flatMap((m) => (m.userId !== undefined && m.role === CALENDAR_ROLE.MANAGER ? [m.userId] : []))
  }

  /* The added members must be in the whitelists of the actor, and the new managers must be users (never guests). */
  private async assertAllowedMembers(user: UserModel, added: CalendarMemberInput[], newManagerIds: number[]): Promise<void> {
    const userIds = added.flatMap((m) => (m.userId !== undefined ? [m.userId] : []))
    const groupIds = added.flatMap((m) => (m.groupId !== undefined ? [m.groupId] : []))
    const [userWhitelist, groupWhitelist] = await Promise.all([
      userIds.length ? this.usersQueries.usersWhitelist(user.id) : Promise.resolve<number[]>([]),
      groupIds.length ? this.usersQueries.groupsWhitelist(user.id) : Promise.resolve<number[]>([])
    ])
    if (userIds.some((id) => !userWhitelist.includes(id)) || groupIds.some((id) => !groupWhitelist.includes(id))) {
      this.logger.warn({ tag: this.assertAllowedMembers.name, msg: `user (${user.id}) cannot add a member : not in the members whitelist` })
      this.fail(CALENDAR_ERROR.INVALID_MEMBER, HttpStatus.BAD_REQUEST, 'A member cannot be added')
    }
    if (newManagerIds.length && !(await this.usersQueries.usersHaveRole(newManagerIds, USER_ROLE.USER))) {
      this.fail(CALENDAR_ERROR.INVALID_MEMBER, HttpStatus.BAD_REQUEST, 'Only users can be calendar managers')
    }
  }

  /* A space has at most one calendar, and only its managers (or an administrator) can link one to it. */
  private async assertLinkableSpace(user: UserModel, spaceId: number): Promise<void> {
    const space = await this.spacesQueries.getSpaceAsAdminOrManager(user, spaceId)
    // An administrator sees every space: for them, nothing found means an unknown space.
    if (!space && !user.isAdmin) {
      this.fail(CALENDAR_ERROR.FORBIDDEN, HttpStatus.FORBIDDEN, 'You are not allowed to link this space')
    }
    if (!space?.enabled) {
      this.fail(CALENDAR_ERROR.NOT_FOUND, HttpStatus.NOT_FOUND, 'Space not found')
    }
    if (await this.membersQueries.findCalendarBySpaceId(spaceId)) {
      this.failSpaceAlreadyLinked()
    }
  }

  /* The unique index on the space is the final guard against two concurrent links. */
  private async withSpaceLink<T>(spaceId: number | null | undefined, write: () => Promise<T>): Promise<T> {
    try {
      return await write()
    } catch (e) {
      if (spaceId != null && (await this.membersQueries.findCalendarBySpaceId(spaceId))) {
        this.failSpaceAlreadyLinked()
      }
      throw e
    }
  }

  private failSpaceAlreadyLinked(): never {
    this.fail(CALENDAR_ERROR.SPACE_ALREADY_LINKED, HttpStatus.CONFLICT, 'A calendar is already linked to this space')
  }

  private failWithoutManager(): never {
    this.fail(CALENDAR_ERROR.NO_MANAGER, HttpStatus.BAD_REQUEST, 'A calendar must keep at least one active user as manager')
  }

  private fail(code: CalendarErrorCode, status: HttpStatus, message: string): never {
    throw new HttpException({ code, message }, status)
  }

  private toSource(user: UserModel, source: CalendarUserSource, preferences: CalendarUserPreference[]): CalendarSourceProps {
    const canWrite = source.enabled && CALENDAR_WRITE_ROLES.includes(source.role)
    return {
      id: calendarSourceKey(source.id),
      calendarId: source.id,
      scope: CALENDAR_SCOPE.COLLABORATIVE,
      name: source.name,
      color: source.color,
      enabled: source.enabled,
      role: source.role,
      roleLabel: CALENDAR_ROLE_LABELS[source.role],
      canCreate: canWrite,
      canEdit: canWrite,
      canDelete: canWrite,
      isManager: user.isAdmin || source.role === CALENDAR_ROLE.MANAGER,
      conflictPolicy: source.conflictPolicy,
      linkedSpaceId: source.spaceId,
      memberCount: source.memberCount,
      ...preferenceFields(preferences, source.id)
    }
  }

  private async toDetails(user: UserModel, calendar: Calendar, role: CalendarRole | null): Promise<CalendarDetails> {
    const members = await this.membersQueries.findMembers(calendar.id)
    return {
      id: calendar.id,
      name: calendar.name,
      description: calendar.description,
      color: calendar.color,
      timezone: calendar.timezone,
      spaceId: calendar.spaceId,
      conflictPolicy: calendar.conflictPolicy,
      enabled: calendar.enabled,
      disabledAt: calendar.disabledAt,
      createdAt: calendar.createdAt,
      modifiedAt: calendar.modifiedAt,
      role,
      roleLabel: role === null ? null : CALENDAR_ROLE_LABELS[role],
      isManager: user.isAdmin || role === CALENDAR_ROLE.MANAGER,
      memberCount: members.length,
      members
    }
  }
}
