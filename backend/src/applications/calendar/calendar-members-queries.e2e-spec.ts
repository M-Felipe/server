import { NestFastifyApplication } from '@nestjs/platform-fastify'
import { randomUUID } from 'node:crypto'
import { appBootstrap } from '../../app.bootstrap.js'
import { USER_PERMISSION, USER_ROLE } from '../users/constants/user.js'
import { MEMBER_TYPE } from '../users/constants/member.js'
import type { CreateOrUpdateGroupDto } from '../users/dto/create-or-update-group.dto.js'
import type { CreateUserDto } from '../users/dto/create-or-update-user.dto.js'
import type { DeleteUserDto } from '../users/dto/delete-user.dto.js'
import type { UserModel } from '../users/models/user.model.js'
import { AdminUsersManager } from '../users/services/admin-users-manager.service.js'
import { generateUserTest } from '../users/utils/test.js'
import { CALENDAR_ROLE } from './constants/calendar.js'
import { CalendarMembersQueries } from './services/calendar-members-queries.service.js'

describe('Calendar members queries (e2e)', () => {
  let app: NestFastifyApplication
  let adminUsersManager: AdminUsersManager
  let queries: CalendarMembersQueries
  let manager: UserModel
  let member: UserModel
  let guest: UserModel
  let groupId: number
  let calendarId: number

  const namePrefix = `calendar-members-e2e-${randomUUID().replaceAll('-', '').slice(0, 12)}`

  beforeAll(async () => {
    app = await appBootstrap()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
    adminUsersManager = app.get(AdminUsersManager)
    queries = app.get(CalendarMembersQueries)
    manager = await createTestUser(USER_ROLE.USER)
    member = await createTestUser(USER_ROLE.USER)
    guest = await createTestUser(USER_ROLE.GUEST)
    groupId = (await adminUsersManager.createGroup({ name: `${namePrefix}-group` } as CreateOrUpdateGroupDto)).id
    await adminUsersManager.addUsersToGroup(groupId, [member.id])
  })

  afterAll(async () => {
    if (calendarId) {
      await queries.deleteNow(calendarId)
    }
    if (groupId) {
      await adminUsersManager.deleteGroup(groupId)
    }
    for (const user of [manager, member, guest]) {
      if (user) {
        await adminUsersManager.deleteUserOrGuest(user.id, user.login, { deleteSpace: true } satisfies DeleteUserDto)
      }
    }
    await app.close()
  })

  it('does not create a calendar without an active user as manager', async () => {
    const before = (await queries.findAllForAdmin()).length
    for (const members of [[{ userId: member.id, role: CALENDAR_ROLE.EDITOR }], [{ userId: guest.id, role: CALENDAR_ROLE.MANAGER }]]) {
      await expect(queries.createCalendar({ name: namePrefix, createdByUserId: manager.id }, members)).resolves.toEqual({ status: 'no_manager' })
    }
    expect((await queries.findAllForAdmin()).length).toBe(before)
  })

  it('creates a calendar with the default values and its members', async () => {
    const result = await queries.createCalendar({ name: namePrefix, createdByUserId: manager.id }, [
      { userId: manager.id, role: CALENDAR_ROLE.MANAGER },
      { userId: guest.id, role: CALENDAR_ROLE.FREE_BUSY },
      { groupId, role: CALENDAR_ROLE.EDITOR }
    ])
    expect(result.status).toBe('created')
    calendarId = (result as { id: number }).id

    expect(await queries.findCalendarById(calendarId)).toMatchObject({
      name: namePrefix,
      color: '#1c68b0',
      timezone: 'UTC',
      conflictPolicy: 'warn',
      enabled: true,
      spaceId: null
    })
    const members = await queries.findMembers(calendarId)
    expect(members.map(({ type, role }) => [type, role])).toEqual([
      [MEMBER_TYPE.USER, CALENDAR_ROLE.MANAGER],
      [MEMBER_TYPE.GROUP, CALENDAR_ROLE.EDITOR],
      [MEMBER_TYPE.GUEST, CALENDAR_ROLE.FREE_BUSY]
    ])
    expect(members[1].name).toBe(`${namePrefix}-group`)
    expect(members[2].name).toBeTruthy()
  })

  it('resolves the role from direct and group memberships, keeping the highest', async () => {
    // only through the group
    await expect(queries.findMemberRole(member.id, calendarId)).resolves.toBe(CALENDAR_ROLE.EDITOR)
    await expect(queries.findMemberRole(guest.id, calendarId)).resolves.toBe(CALENDAR_ROLE.FREE_BUSY)

    await queries.replaceMembers(
      calendarId,
      [
        { userId: manager.id, role: CALENDAR_ROLE.MANAGER },
        { userId: member.id, role: CALENDAR_ROLE.VIEWER },
        { groupId, role: CALENDAR_ROLE.EDITOR }
      ],
      manager.id
    )
    await expect(queries.findMemberRole(member.id, calendarId)).resolves.toBe(CALENDAR_ROLE.EDITOR)
    await expect(queries.findMemberRole(guest.id, calendarId)).resolves.toBeNull()

    const [source] = await queries.findCollaborativeSourcesForUser(member.id)
    expect(source).toMatchObject({ id: calendarId, role: CALENDAR_ROLE.EDITOR, memberCount: 3 })
    await expect(queries.findCollaborativeSourcesForUser(guest.id)).resolves.toEqual([])
  })

  it('rejects a group as manager (database constraint)', async () => {
    await expect(
      queries.replaceMembers(
        calendarId,
        [
          { userId: manager.id, role: CALENDAR_ROLE.MANAGER },
          { groupId, role: CALENDAR_ROLE.MANAGER }
        ],
        manager.id
      )
    ).rejects.toThrow()
    expect((await queries.findMembers(calendarId)).length).toBe(3)
  })

  it('rolls back a change that would leave the calendar without a manager', async () => {
    await expect(queries.replaceMembers(calendarId, [{ userId: member.id, role: CALENDAR_ROLE.EDITOR }], manager.id)).resolves.toEqual({
      status: 'no_manager'
    })
    await expect(queries.leave(manager.id, calendarId)).resolves.toBe('no_manager')
    await expect(queries.findMemberRole(manager.id, calendarId)).resolves.toBe(CALENDAR_ROLE.MANAGER)
    expect((await queries.findMembers(calendarId)).length).toBe(3)
  })

  it('removes only the direct membership when a member leaves', async () => {
    await expect(queries.leave(member.id, calendarId)).resolves.toBe('left')
    await expect(queries.leave(member.id, calendarId)).resolves.toBe('not_member')
    await expect(queries.findMemberRole(member.id, calendarId)).resolves.toBe(CALENDAR_ROLE.EDITOR)
  })

  it('keeps one preference row per source and only changes the provided values', async () => {
    await queries.upsertPreference(manager.id, null, { colorOverride: '#000000' })
    await queries.upsertPreference(manager.id, null, { visibleInOverlay: false })
    await queries.upsertPreference(manager.id, calendarId, {})
    await queries.upsertPreference(manager.id, calendarId, {})

    const preferences = await queries.findPreferences(manager.id)
    expect(preferences.length).toBe(2)
    expect(preferences.find((p) => p.sourceKey === 'personal')).toMatchObject({
      isPersonal: true,
      calendarId: null,
      colorOverride: '#000000',
      visibleInOverlay: false,
      includeInConflictCheck: true,
      notifyOnEvents: false
    })
    expect(preferences.find((p) => p.sourceKey === `cal:${calendarId}`)).toMatchObject({ isPersonal: false, calendarId, visibleInOverlay: true })
  })

  it('hides a disabled calendar from its members and never restarts its retention', async () => {
    await expect(queries.disableCalendar(calendarId, manager.id)).resolves.toBe(true)
    await expect(queries.disableCalendar(calendarId, manager.id)).resolves.toBe(false)
    await expect(queries.findMemberRole(manager.id, calendarId)).resolves.toBeNull()
    await expect(queries.findCollaborativeSourcesForUser(manager.id)).resolves.toEqual([])
    expect((await queries.findAllForAdmin()).find((c) => c.id === calendarId)).toMatchObject({ enabled: false, memberCount: 2 })
  })

  it('deletes the members and preferences along with the calendar (cascade)', async () => {
    await expect(queries.deleteNow(calendarId)).resolves.toBe(true)
    await expect(queries.findMembers(calendarId)).resolves.toEqual([])
    expect((await queries.findPreferences(manager.id)).map((p) => p.sourceKey)).toEqual(['personal'])
    calendarId = 0
  })

  it('only gives as recipients the members who have the calendar permission', async () => {
    const extra = [
      // other calendar permissions do not give the access
      await createTestUser(USER_ROLE.USER, `${USER_PERMISSION.CALENDAR_ADMIN},${USER_PERMISSION.CALENDAR_EDIT_ALL}`),
      await createTestUser(USER_ROLE.USER, `${USER_PERMISSION.SPACES},${USER_PERMISSION.CALENDAR}`),
      await createTestUser(USER_ROLE.ADMINISTRATOR),
      await createTestUser(USER_ROLE.LINK, USER_PERMISSION.CALENDAR)
    ]
    const [otherPermissions, permitted, admin, link] = extra
    try {
      const result = await queries.createCalendar({ name: namePrefix, createdByUserId: permitted.id }, [
        { userId: permitted.id, role: CALENDAR_ROLE.MANAGER },
        { userId: otherPermissions.id, role: CALENDAR_ROLE.EDITOR },
        { userId: admin.id, role: CALENDAR_ROLE.VIEWER },
        { userId: guest.id, role: CALENDAR_ROLE.FREE_BUSY },
        { userId: link.id, role: CALENDAR_ROLE.VIEWER },
        { groupId, role: CALENDAR_ROLE.VIEWER }
      ])
      calendarId = (result as { id: number }).id
      const recipients = await queries.findRecipients(calendarId)
      expect(recipients.map((r) => r.userId).sort((a, b) => a - b)).toEqual([permitted.id, admin.id, guest.id].sort((a, b) => a - b))
    } finally {
      for (const user of extra) {
        await adminUsersManager.deleteUserOrGuest(user.id, user.login, { deleteSpace: true } satisfies DeleteUserDto)
      }
    }
  })

  async function createTestUser(role: USER_ROLE, permissions = ''): Promise<UserModel> {
    const { applications: _applications, ...base } = generateUserTest(false)
    return adminUsersManager.createUserOrGuest({ ...base, permissions } as CreateUserDto, role)
  }
})
