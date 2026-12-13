import { Inject, Injectable } from '@nestjs/common'
import { and, asc, count, countDistinct, desc, eq, exists, getTableColumns, inArray, lt, lte, or, type SQL, sql } from 'drizzle-orm'
import { alias, type AnyMySqlColumn } from 'drizzle-orm/mysql-core'
import { DB_TOKEN_PROVIDER } from '../../../infrastructure/database/constants.js'
import type { DBSchema } from '../../../infrastructure/database/interfaces/database.interface.js'
import { dbCheckAffectedRows, dbGetInsertedId } from '../../../infrastructure/database/utils.js'
import { GROUP_TYPE } from '../../users/constants/group.js'
import { MEMBER_TYPE } from '../../users/constants/member.js'
import { USER_PERMISSION, USER_ROLE } from '../../users/constants/user.js'
import { groups } from '../../users/schemas/groups.schema.js'
import { usersGroups } from '../../users/schemas/users-groups.schema.js'
import { userFullNameSQL, users } from '../../users/schemas/users.schema.js'
import { CALENDAR_ROLE, type CalendarRole, calendarSourceKey } from '../constants/calendar.js'
import type { CalendarMemberInput, CalendarMemberProps, CalendarUserSource } from '../interfaces/calendar-props.interface.js'
import { calendarMembers } from '../schemas/calendar-members.schema.js'
import { calendarUserPreferences } from '../schemas/calendar-user-preferences.schema.js'
import type { Calendar, CalendarUserPreference } from '../schemas/calendar.interface.js'
import { calendars } from '../schemas/calendars.schema.js'
import { type CalendarMembersDiff, type CalendarRecipient, diffCalendarMembers } from '../utils/members.js'

type Transaction = Parameters<Parameters<DBSchema['transaction']>[0]>[0]

export type CreateCalendarValues = Omit<typeof calendars.$inferInsert, 'id' | 'createdAt' | 'modifiedAt'>

export type UpdateCalendarValues = Partial<Omit<CreateCalendarValues, 'createdByUserId'>> & { modifiedAt?: Date }

export type CalendarPreferenceValues = Partial<
  Pick<CalendarUserPreference, 'visibleInOverlay' | 'colorOverride' | 'notifyOnEvents' | 'includeInConflictCheck'>
>

/* `no_manager`: nothing was written because the calendar would be left without an active manager. */
export type CreateCalendarResult = { status: 'created'; id: number } | { status: 'no_manager' }
export type ReplaceMembersResult = ({ status: 'replaced' } & CalendarMembersDiff) | { status: 'not_found' } | { status: 'no_manager' }
export type LeaveCalendarStatus = 'left' | 'not_member' | 'no_manager'

/* Thrown inside a transaction to roll it back. */
class NoActiveManagerError extends Error {}

/*
  Collaborative calendars, their members and the user preferences.
  Nothing is cached: these rows drive the access control and must be read as they are stored.
  Permissions and member whitelists are checked by the callers.
*/
@Injectable()
export class CalendarMembersQueries {
  constructor(@Inject(DB_TOKEN_PROVIDER) private readonly db: DBSchema) {}

  findCollaborativeSourcesForUser(userId: number, includeDisabled = false): Promise<CalendarUserSource[]> {
    // The members joined for the count are not restricted to the user, unlike the ones giving the role.
    const allMembers = alias(calendarMembers, 'all_members')
    return this.db
      .select({
        id: calendars.id,
        name: calendars.name,
        description: calendars.description,
        color: calendars.color,
        timezone: calendars.timezone,
        spaceId: calendars.spaceId,
        conflictPolicy: calendars.conflictPolicy,
        enabled: calendars.enabled,
        role: this.effectiveRole(),
        memberCount: countDistinct(allMembers.id)
      })
      .from(calendarMembers)
      .innerJoin(calendars, eq(calendars.id, calendarMembers.calendarId))
      .innerJoin(allMembers, eq(allMembers.calendarId, calendars.id))
      .where(and(includeDisabled ? undefined : eq(calendars.enabled, true), this.isMembershipOf(userId)))
      .groupBy(calendars.id)
      .orderBy(asc(calendars.name), asc(calendars.id))
  }

  /* Effective role of a user (highest of the direct and group memberships), null if not a member.
     A disabled calendar also gives null, unless `includeDisabled` is set. */
  async findMemberRole(userId: number, calendarId: number, includeDisabled = false): Promise<CalendarRole | null> {
    const [row] = await this.db
      .select({ role: this.effectiveRole() })
      .from(calendarMembers)
      .innerJoin(calendars, eq(calendars.id, calendarMembers.calendarId))
      .where(and(eq(calendarMembers.calendarId, calendarId), includeDisabled ? undefined : eq(calendars.enabled, true), this.isMembershipOf(userId)))
    // FREE_BUSY is 0: only the absence of a membership (NULL) means no role.
    return row?.role ?? null
  }

  /* Every active member of the calendar allowed to use the calendar application, so that nobody else gets its
     titles and dates. Members follow the rule of `isMembershipOf`: subgroups give no access. */
  async findRecipients(calendarId: number): Promise<CalendarRecipient[]> {
    const rows = await this.db
      .select({
        userId: users.id,
        role: this.effectiveRole(),
        notifyOnEvents: sql`MAX(COALESCE(${calendarUserPreferences.notifyOnEvents}, 0))`.mapWith(Number)
      })
      .from(calendarMembers)
      .leftJoin(usersGroups, eq(usersGroups.groupId, calendarMembers.groupId))
      .innerJoin(users, eq(users.id, sql`COALESCE(${calendarMembers.userId}, ${usersGroups.userId})`))
      .leftJoin(
        calendarUserPreferences,
        and(eq(calendarUserPreferences.userId, users.id), eq(calendarUserPreferences.sourceKey, calendarSourceKey(calendarId)))
      )
      .where(and(eq(calendarMembers.calendarId, calendarId), eq(users.isActive, true), this.canUseCalendar()))
      .groupBy(users.id)
    return rows.map((row) => ({ ...row, notifyOnEvents: row.notifyOnEvents === 1 }))
  }

  async findCalendarById(id: number): Promise<Calendar | undefined> {
    const [calendar] = await this.db.select().from(calendars).where(eq(calendars.id, id)).limit(1)
    return calendar
  }

  async findCalendarBySpaceId(spaceId: number): Promise<Calendar | undefined> {
    const [calendar] = await this.db.select().from(calendars).where(eq(calendars.spaceId, spaceId)).limit(1)
    return calendar
  }

  findMembers(calendarId: number): Promise<CalendarMemberProps[]> {
    const name = sql<string>`IF(${calendarMembers.groupId} IS NULL, COALESCE(NULLIF(${userFullNameSQL(users)}, ''), ${users.login}), ${groups.name})`
    return this.db
      .select({
        userId: calendarMembers.userId,
        groupId: calendarMembers.groupId,
        type: sql<MEMBER_TYPE>`CASE
          WHEN ${calendarMembers.groupId} IS NULL THEN IF(${users.role} = ${USER_ROLE.GUEST}, ${MEMBER_TYPE.GUEST}, ${MEMBER_TYPE.USER})
          ELSE IF(${groups.type} = ${GROUP_TYPE.PERSONAL}, ${MEMBER_TYPE.PGROUP}, ${MEMBER_TYPE.GROUP})
        END`,
        name,
        login: users.login,
        role: calendarMembers.role,
        createdAt: calendarMembers.createdAt
      })
      .from(calendarMembers)
      .leftJoin(users, eq(users.id, calendarMembers.userId))
      .leftJoin(groups, eq(groups.id, calendarMembers.groupId))
      .where(eq(calendarMembers.calendarId, calendarId))
      .orderBy(desc(calendarMembers.role), asc(name), asc(calendarMembers.id))
  }

  /* Every calendar, disabled ones included. */
  findAllForAdmin(): Promise<(Calendar & { memberCount: number })[]> {
    return this.db
      .select({ ...getTableColumns(calendars), memberCount: count(calendarMembers.id) })
      .from(calendars)
      .leftJoin(calendarMembers, eq(calendarMembers.calendarId, calendars.id))
      .groupBy(calendars.id)
      .orderBy(asc(calendars.name), asc(calendars.id))
  }

  async createCalendar(values: CreateCalendarValues, members: CalendarMemberInput[]): Promise<CreateCalendarResult> {
    return this.keepingAManager(async (tx) => {
      const id = dbGetInsertedId(await tx.insert(calendars).values(values))
      await this.insertMembers(tx, id, members, values.createdByUserId ?? null)
      await this.assertActiveManager(tx, id)
      return { status: 'created', id } as const
    })
  }

  async updateCalendar(id: number, values: UpdateCalendarValues): Promise<boolean> {
    return dbCheckAffectedRows(await this.db.update(calendars).set(values).where(eq(calendars.id, id)).limit(1), 1, false)
  }

  /* `values` are the calendar properties changed along with the members: both are written, or neither. */
  replaceMembers(
    calendarId: number,
    members: CalendarMemberInput[],
    actorUserId: number,
    values?: UpdateCalendarValues
  ): Promise<ReplaceMembersResult> {
    return this.keepingAManager(async (tx) => {
      if (!(await this.lockCalendar(tx, calendarId))) {
        return { status: 'not_found' } as const
      }
      const current = await tx
        .select({ id: calendarMembers.id, userId: calendarMembers.userId, groupId: calendarMembers.groupId, role: calendarMembers.role })
        .from(calendarMembers)
        .where(eq(calendarMembers.calendarId, calendarId))
      const diff = diffCalendarMembers(current, members)
      if (diff.remove.length) {
        await tx.delete(calendarMembers).where(
          inArray(
            calendarMembers.id,
            diff.remove.map((member) => member.id)
          )
        )
      }
      for (const { id, role } of diff.update) {
        await tx.update(calendarMembers).set({ role }).where(eq(calendarMembers.id, id)).limit(1)
      }
      await this.insertMembers(tx, calendarId, diff.add, actorUserId)
      await this.assertActiveManager(tx, calendarId)
      if (values) {
        await tx.update(calendars).set(values).where(eq(calendars.id, calendarId)).limit(1)
      }
      return { status: 'replaced', ...diff } as const
    })
  }

  /* Removes the direct membership of a user; rights inherited from a group are not affected. */
  async leave(userId: number, calendarId: number): Promise<LeaveCalendarStatus> {
    const { status } = await this.keepingAManager(async (tx) => {
      await this.lockCalendar(tx, calendarId)
      const [member] = await tx
        .select({ id: calendarMembers.id, role: calendarMembers.role })
        .from(calendarMembers)
        .where(and(eq(calendarMembers.calendarId, calendarId), eq(calendarMembers.userId, userId)))
        .limit(1)
      if (!member) {
        return { status: 'not_member' } as const
      }
      await tx.delete(calendarMembers).where(eq(calendarMembers.id, member.id)).limit(1)
      if (member.role === CALENDAR_ROLE.MANAGER) {
        await this.assertActiveManager(tx, calendarId)
      }
      return { status: 'left' } as const
    })
    return status
  }

  /* Returns false if the calendar is unknown or already disabled, so the retention period is never restarted. */
  async disableCalendar(id: number, userId: number): Promise<boolean> {
    return dbCheckAffectedRows(
      await this.db
        .update(calendars)
        .set({ enabled: false, disabledAt: new Date(), updatedByUserId: userId })
        .where(and(eq(calendars.id, id), eq(calendars.enabled, true)))
        .limit(1),
      1,
      false
    )
  }

  /* Permanent deletion: members, preferences and events are removed by cascade. */
  async deleteNow(id: number): Promise<boolean> {
    return dbCheckAffectedRows(await this.db.delete(calendars).where(eq(calendars.id, id)).limit(1), 1, false)
  }

  /* Permanently deletes the calendars disabled before the given date, in a single statement so that
     a calendar enabled again in the meantime is never removed. Returns the number of deleted calendars. */
  async deleteExpired(disabledBefore: Date): Promise<number> {
    const result = await this.db.delete(calendars).where(and(eq(calendars.enabled, false), lt(calendars.disabledAt, disabledBefore)))
    return result[0].affectedRows
  }

  findPreferences(userId: number): Promise<CalendarUserPreference[]> {
    return this.db.select().from(calendarUserPreferences).where(eq(calendarUserPreferences.userId, userId))
  }

  /* calendarId is null for the personal calendar. Only the provided values are changed on an existing row. */
  async upsertPreference(userId: number, calendarId: number | null, values: CalendarPreferenceValues): Promise<void> {
    const sourceKey = calendarSourceKey(calendarId)
    await this.db
      .insert(calendarUserPreferences)
      .values({ ...values, userId, calendarId, isPersonal: calendarId === null, sourceKey })
      .onDuplicateKeyUpdate({ set: { ...values, sourceKey } })
  }

  private effectiveRole(): SQL<CalendarRole> {
    return sql`MAX(${calendarMembers.role})`.mapWith(Number) as SQL<CalendarRole>
  }

  /* Direct membership of the user, or membership of a group they belong to. */
  private isMembershipOf(userId: number): SQL {
    return or(
      eq(calendarMembers.userId, userId),
      sql`${calendarMembers.groupId} IN (SELECT ${usersGroups.groupId} FROM ${usersGroups} WHERE ${usersGroups.userId} = ${userId})`
    ) as SQL
  }

  /*
    The SQL form of `UserModel.havePermission(CALENDAR)` on the `users` row of the outer query: administrators always,
    guests by their fixed permissions, users by their own permissions or those of their groups, links never.
  */
  private canUseCalendar(): SQL {
    const userGroups = alias(usersGroups, 'permission_users_groups')
    const permissionGroups = alias(groups, 'permission_groups')
    const grants = (permissions: AnyMySqlColumn): SQL => sql`FIND_IN_SET(${USER_PERMISSION.CALENDAR}, ${permissions})`
    const grantedByGroup = this.db
      .select({ id: permissionGroups.id })
      .from(userGroups)
      .innerJoin(permissionGroups, eq(permissionGroups.id, userGroups.groupId))
      .where(and(eq(userGroups.userId, users.id), grants(permissionGroups.permissions)))
    return or(
      // Guests always have the calendar permission (GUEST_PERMISSION).
      inArray(users.role, [USER_ROLE.ADMINISTRATOR, USER_ROLE.GUEST]),
      and(eq(users.role, USER_ROLE.USER), or(grants(users.permissions), exists(grantedByGroup)))
    ) as SQL
  }

  private async insertMembers(tx: Transaction, calendarId: number, members: CalendarMemberInput[], addedByUserId: number | null): Promise<void> {
    if (!members.length) return
    await tx.insert(calendarMembers).values(members.map(({ userId, groupId, role }) => ({ calendarId, userId, groupId, role, addedByUserId })))
  }

  /* Serializes the membership changes of a calendar, so two concurrent ones cannot both remove "the other" manager. */
  private async lockCalendar(tx: Transaction, calendarId: number): Promise<boolean> {
    const rows = await tx.select({ id: calendars.id }).from(calendars).where(eq(calendars.id, calendarId)).for('update')
    return rows.length > 0
  }

  /* An active manager is an enabled user account (never a guest or a link). Rolls the transaction back otherwise. */
  private async assertActiveManager(tx: Transaction, calendarId: number): Promise<void> {
    const [row] = await tx
      .select({ total: count() })
      .from(calendarMembers)
      .innerJoin(users, eq(users.id, calendarMembers.userId))
      .where(
        and(
          eq(calendarMembers.calendarId, calendarId),
          eq(calendarMembers.role, CALENDAR_ROLE.MANAGER),
          eq(users.isActive, true),
          lte(users.role, USER_ROLE.USER)
        )
      )
    if (!row?.total) {
      throw new NoActiveManagerError()
    }
  }

  private async keepingAManager<T>(work: (tx: Transaction) => Promise<T>): Promise<T | { status: 'no_manager' }> {
    try {
      return await this.db.transaction(work)
    } catch (e) {
      if (e instanceof NoActiveManagerError) {
        return { status: 'no_manager' }
      }
      throw e
    }
  }
}
