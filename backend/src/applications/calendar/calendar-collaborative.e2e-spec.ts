import { NestFastifyApplication } from '@nestjs/platform-fastify'
import { randomUUID } from 'node:crypto'
import { appBootstrap } from '../../app.bootstrap.js'
import { AuthManager } from '../../authentication/auth.service.js'
import { SpacesQueries } from '../spaces/services/spaces-queries.service.js'
import { USER_PERMISSION, USER_PERMS_SEP, USER_ROLE } from '../users/constants/user.js'
import type { CreateOrUpdateGroupDto } from '../users/dto/create-or-update-group.dto.js'
import type { CreateUserDto } from '../users/dto/create-or-update-user.dto.js'
import type { DeleteUserDto } from '../users/dto/delete-user.dto.js'
import type { UserModel } from '../users/models/user.model.js'
import { AdminUsersManager } from '../users/services/admin-users-manager.service.js'
import { generateUserTest } from '../users/utils/test.js'
import { CALENDAR_ROLE } from './constants/calendar.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import { CalendarCollaborativeManager } from './services/calendar-collaborative-manager.service.js'
import { CalendarMembersQueries } from './services/calendar-members-queries.service.js'
import { MS_PER_DAY } from './utils/dates.js'

const CALENDARS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.CALENDARS}`
const EVENTS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.EVENTS}`
const SOURCES_URL = `${CALENDARS_URL}/${CALENDAR_ROUTE.COLLABORATIVE}`

interface TestUser {
  user: UserModel
  token: string
}

describe('Collaborative calendars (e2e)', () => {
  let app: NestFastifyApplication
  let authManager: AuthManager
  let adminUsersManager: AdminUsersManager
  let queries: CalendarMembersQueries
  let calendarManager: CalendarCollaborativeManager
  let spacesQueries: SpacesQueries
  let owner: TestUser
  let member: TestUser
  let groupMember: TestUser
  let outsider: TestUser
  let adminPermissionOnly: TestUser
  let admin: TestUser
  let guest: TestUser
  let groupId: number
  let spaceId: number
  let calendarId: number

  const namePrefix = `calendar-collab-e2e-${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const createdCalendarIds: number[] = []
  const createdUsers: UserModel[] = []
  const managerPermissions = [USER_PERMISSION.CALENDAR, USER_PERMISSION.CALENDAR_ADMIN].join(USER_PERMS_SEP)

  beforeAll(async () => {
    app = await appBootstrap()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
    authManager = app.get(AuthManager)
    adminUsersManager = app.get(AdminUsersManager)
    queries = app.get(CalendarMembersQueries)
    calendarManager = app.get(CalendarCollaborativeManager)
    spacesQueries = app.get(SpacesQueries)

    // Every account is created before the first request: the member whitelists are cached.
    owner = await createTestUser(managerPermissions)
    member = await createTestUser(USER_PERMISSION.CALENDAR)
    groupMember = await createTestUser(USER_PERMISSION.CALENDAR)
    outsider = await createTestUser(managerPermissions)
    adminPermissionOnly = await createTestUser(USER_PERMISSION.CALENDAR_ADMIN)
    // No application permission: the administrator requests rely on the role bypass.
    admin = await createTestUser('', USER_ROLE.ADMINISTRATOR)
    guest = await createTestUser(managerPermissions, USER_ROLE.GUEST)
    groupId = (await adminUsersManager.createGroup({ name: `${namePrefix}-group` } as CreateOrUpdateGroupDto)).id
    await adminUsersManager.addUsersToGroup(groupId, [groupMember.user.id])
    spaceId = await spacesQueries.createSpace({ name: namePrefix, alias: namePrefix, enabled: true } as any)
  })

  afterAll(async () => {
    for (const id of createdCalendarIds) {
      await queries.deleteNow(id)
    }
    if (spaceId) {
      await spacesQueries.deleteSpace(spaceId, true)
    }
    if (groupId) {
      await adminUsersManager.deleteGroup(groupId)
    }
    for (const user of createdUsers) {
      await adminUsersManager.deleteUserOrGuest(user.id, user.login, { deleteSpace: true } satisfies DeleteUserDto)
    }
    await app.close()
  })

  it('should reject the unauthenticated requests', async () => {
    expect((await app.inject({ method: 'GET', url: SOURCES_URL })).statusCode).toEqual(401)
    expect((await app.inject({ method: 'POST', url: CALENDARS_URL, body: {} })).statusCode).toEqual(401)
  })

  it('should forbid the creation without calendar_admin and to a guest', async () => {
    const body = { name: namePrefix, members: [{ userId: member.user.id, role: CALENDAR_ROLE.MANAGER }] }
    expect((await create(member, body)).statusCode).toEqual(403)
    expect((await create(guest, body)).statusCode).toEqual(403)
  })

  it('should require calendar_access along with calendar_admin, except from an administrator', async () => {
    const body = (as: TestUser) => ({ name: `${namePrefix}-access`, members: [{ userId: as.user.id, role: CALENDAR_ROLE.MANAGER }] })
    const refused = await create(adminPermissionOnly, body(adminPermissionOnly))
    expect([refused.statusCode, refused.json().code]).toEqual([403, 'forbidden'])
    for (const as of [owner, admin]) {
      const res = await create(as, body(as))
      expect(res.statusCode).toEqual(201)
      // removed at once: the following tests expect no calendar
      await queries.deleteNow(res.json().id)
    }
  })

  it('should reject invalid members', async () => {
    const manager = { userId: owner.user.id, role: CALENDAR_ROLE.MANAGER }
    const invalid: [Record<string, unknown>[], string | null][] = [
      [[manager, manager], null],
      [[manager, { groupId, role: CALENDAR_ROLE.MANAGER }], null],
      [[{ userId: member.user.id, role: CALENDAR_ROLE.EDITOR }], null],
      [[manager, { userId: guest.user.id, role: CALENDAR_ROLE.MANAGER }], 'invalid_member'],
      [[manager, { userId: 2_147_483_647, role: CALENDAR_ROLE.VIEWER }], 'invalid_member'],
      [[manager, { groupId: 2_147_483_647, role: CALENDAR_ROLE.VIEWER }], 'invalid_member']
    ]
    for (const [members, code] of invalid) {
      const res = await create(owner, { name: namePrefix, members })
      expect(res.statusCode).toEqual(400)
      if (code) {
        expect(res.json().code).toBe(code)
      }
    }
    expect((await getSources(owner)).json()).toEqual([])
  })

  it('should create a calendar linked to a space, only once per space', async () => {
    const body = {
      name: namePrefix,
      description: 'Shared agenda',
      color: '#aa0000',
      timezone: 'America/Sao_Paulo',
      conflictPolicy: 'block',
      members: [
        { userId: owner.user.id, role: CALENDAR_ROLE.MANAGER },
        { userId: member.user.id, role: CALENDAR_ROLE.VIEWER },
        { groupId, role: CALENDAR_ROLE.FREE_BUSY }
      ]
    }
    // the owner does not manage this space
    expect((await create(owner, { ...body, spaceId })).statusCode).toEqual(403)

    const res = await create(admin, { ...body, spaceId })
    expect(res.statusCode).toEqual(201)
    calendarId = res.json().id
    createdCalendarIds.push(calendarId)
    expect(res.json()).toMatchObject({ name: namePrefix, spaceId, conflictPolicy: 'block', enabled: true, role: null, memberCount: 3 })

    const again = await create(admin, { ...body, spaceId })
    expect(again.statusCode).toEqual(409)
    expect(again.json().code).toBe('space_already_linked')
  })

  it('should list the calendar to its members with their role', async () => {
    expect((await getSources(member)).json()).toEqual([
      {
        id: `cal:${calendarId}`,
        calendarId,
        scope: 'collaborative',
        name: namePrefix,
        color: '#aa0000',
        enabled: true,
        role: CALENDAR_ROLE.VIEWER,
        roleLabel: 'Viewer',
        canCreate: false,
        canEdit: false,
        canDelete: false,
        isManager: false,
        conflictPolicy: 'block',
        linkedSpaceId: spaceId,
        memberCount: 3,
        visibleInOverlay: true,
        colorOverride: null,
        includeInConflictCheck: true,
        notifyOnEvents: false
      }
    ])
    expect((await getSources(owner)).json()[0]).toMatchObject({ role: CALENDAR_ROLE.MANAGER, isManager: true, canCreate: true })
    expect((await getSources(groupMember)).json()[0]).toMatchObject({ role: CALENDAR_ROLE.FREE_BUSY })
    expect((await getSources(outsider)).json()).toEqual([])
  })

  it('should keep the personal calendar list unchanged', async () => {
    const res = await app.inject({ method: 'GET', url: CALENDARS_URL, headers: headers(member) })
    expect(res.json().map((source: { id: string }) => source.id)).toEqual(['personal'])
  })

  it('should give the details to a viewer only, and hide the calendar from others', async () => {
    const res = await get(member)
    expect(res.statusCode).toEqual(200)
    expect(res.json()).toMatchObject({ id: calendarId, role: CALENDAR_ROLE.VIEWER, isManager: false })
    expect(res.json().members).toHaveLength(3)
    expect((await get(groupMember)).statusCode).toEqual(403)
    for (const response of [await get(outsider), await put(outsider, { name: 'x' }), await remove(outsider), await leave(outsider)]) {
      expect(response.statusCode).toEqual(404)
    }
  })

  it('should not let a viewer nor an editor manage the calendar', async () => {
    expect((await put(member, { name: 'x' })).statusCode).toEqual(403)
    expect((await remove(member)).statusCode).toEqual(403)

    const promoted = await put(owner, {
      members: [
        { userId: owner.user.id, role: CALENDAR_ROLE.MANAGER },
        { userId: member.user.id, role: CALENDAR_ROLE.EDITOR },
        { groupId, role: CALENDAR_ROLE.FREE_BUSY }
      ]
    })
    expect(promoted.statusCode).toEqual(200)
    expect((await getSources(member)).json()[0]).toMatchObject({ role: CALENDAR_ROLE.EDITOR, canCreate: true, canEdit: true, isManager: false })
    expect((await put(member, { name: 'x' })).statusCode).toEqual(403)
  })

  it('should let the manager update the calendar', async () => {
    const res = await put(owner, { name: `${namePrefix}-renamed`, description: null, spaceId: null })
    expect(res.statusCode).toEqual(200)
    expect(res.json()).toMatchObject({ name: `${namePrefix}-renamed`, description: null, spaceId: null, color: '#aa0000', memberCount: 3 })
    expect(await queries.findCalendarById(calendarId)).toMatchObject({ updatedByUserId: owner.user.id })
  })

  it('should keep a manager', async () => {
    const res = await leave(owner)
    expect(res.statusCode).toEqual(400)
    expect(res.json().code).toBe('no_manager')
    expect((await put(owner, { members: [{ userId: member.user.id, role: CALENDAR_ROLE.EDITOR }] })).statusCode).toEqual(400)
  })

  it('should only leave a direct membership', async () => {
    const fromGroup = await leave(groupMember)
    expect(fromGroup.statusCode).toEqual(400)
    expect(fromGroup.json().code).toBe('invalid_member')

    expect((await leave(member)).statusCode).toEqual(204)
    expect((await getSources(member)).json()).toEqual([])
    expect((await get(member)).statusCode).toEqual(404)
  })

  it('should disable the calendar, then let its manager restore it', async () => {
    const event = { calendarId, title: namePrefix, startAt: '2027-03-10T09:00:00.000Z', endAt: '2027-03-10T10:00:00.000Z' }
    expect((await app.inject({ method: 'POST', url: EVENTS_URL, headers: headers(owner), body: event })).statusCode).toEqual(201)
    expect((await remove(owner, true)).statusCode).toEqual(204) // deleteNow is reserved to administrators
    const stored = await queries.findCalendarById(calendarId)
    expect(stored).toMatchObject({ enabled: false })
    expect(stored!.disabledAt).toBeInstanceOf(Date)

    // Only the managers and the administrators still see it.
    expect((await getSources(owner)).json()).toMatchObject([
      { calendarId, enabled: false, isManager: true, canCreate: false, canEdit: false, canDelete: false }
    ])
    expect((await getSources(groupMember)).json()).toEqual([])
    expect((await get(owner)).statusCode).toEqual(200)
    expect((await get(groupMember)).statusCode).toEqual(404)
    expect((await get(admin)).statusCode).toEqual(200)
    const listed = await listEvents(owner, `personal,${calendarId}`)
    expect([listed.statusCode, listed.json()]).toEqual([200, []])
    expect((await listEvents(groupMember, `${calendarId}`)).statusCode).toEqual(404)
    const left = await leave(groupMember)
    expect(left.statusCode).toEqual(400)
    expect(left.json().code).toBe('calendar_disabled')

    const restored = await put(owner, { enabled: true })
    expect(restored.statusCode).toEqual(200)
    expect(restored.json()).toMatchObject({ enabled: true, disabledAt: null })
  })

  it('should keep the calendar and its events when its space is deleted', async () => {
    const doomed = `${namePrefix}-doomed`
    const doomedSpaceId = await spacesQueries.createSpace({ name: doomed, alias: doomed, enabled: true } as any)
    const res = await create(admin, { name: doomed, spaceId: doomedSpaceId, members: [{ userId: owner.user.id, role: CALENDAR_ROLE.MANAGER }] })
    expect(res.statusCode).toEqual(201)
    const id: number = res.json().id
    createdCalendarIds.push(id)
    const event = { calendarId: id, title: doomed, startAt: '2027-03-11T09:00:00.000Z', endAt: '2027-03-11T10:00:00.000Z' }
    expect((await app.inject({ method: 'POST', url: EVENTS_URL, headers: headers(owner), body: event })).statusCode).toEqual(201)

    await expect(spacesQueries.deleteSpace(doomedSpaceId, true)).resolves.toBe(true)

    expect(await queries.findCalendarById(id)).toMatchObject({ spaceId: null, enabled: true })
    expect((await listEvents(owner, `${id}`)).json()).toMatchObject([{ title: doomed, calendarId: id }])
  })

  it('should permanently delete the calendars disabled for more than 30 days', async () => {
    const recent = await createOwned(`${namePrefix}-recent`)
    const expired = await createOwned(`${namePrefix}-expired`)
    await queries.updateCalendar(recent, { enabled: false, disabledAt: new Date(Date.now() - 29 * MS_PER_DAY) })
    await queries.updateCalendar(expired, { enabled: false, disabledAt: new Date(Date.now() - 31 * MS_PER_DAY) })

    await calendarManager.deleteExpiredCalendars()

    expect(await queries.findCalendarById(expired)).toBeUndefined()
    expect(await queries.findMembers(expired)).toEqual([])
    expect(await queries.findCalendarById(recent)).toBeDefined()
    expect(await queries.findCalendarById(calendarId)).toBeDefined()
  })

  it('should let an administrator delete the calendar now', async () => {
    expect((await remove(admin, true)).statusCode).toEqual(204)
    expect(await queries.findCalendarById(calendarId)).toBeUndefined()
    expect(await queries.findMembers(calendarId)).toEqual([])
    expect((await get(admin)).statusCode).toEqual(404)
  })

  it('should reject an invalid id', async () => {
    const res = await app.inject({ method: 'GET', url: `${CALENDARS_URL}/abc`, headers: headers(owner) })
    expect(res.statusCode).toEqual(400)
  })

  /* Helpers */

  async function createTestUser(permissions: string, role: USER_ROLE = USER_ROLE.USER): Promise<TestUser> {
    const { applications: _applications, ...base } = generateUserTest(false)
    const user = await adminUsersManager.createUserOrGuest({ ...base, permissions } as CreateUserDto, role)
    createdUsers.push(user)
    return { user, token: (await authManager.getTokens(user)).access }
  }

  async function createOwned(name: string): Promise<number> {
    const res = await create(owner, { name, members: [{ userId: owner.user.id, role: CALENDAR_ROLE.MANAGER }] })
    expect(res.statusCode).toEqual(201)
    createdCalendarIds.push(res.json().id)
    return res.json().id
  }

  function headers({ token }: TestUser) {
    return { authorization: `Bearer ${token}` }
  }

  function getSources(as: TestUser) {
    return app.inject({ method: 'GET', url: SOURCES_URL, headers: headers(as) })
  }

  function listEvents(as: TestUser, calendarIds: string) {
    const query = { from: '2027-03-01T00:00:00.000Z', to: '2027-04-01T00:00:00.000Z', calendarIds }
    return app.inject({ method: 'GET', url: EVENTS_URL, headers: headers(as), query })
  }

  function create(as: TestUser, body: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: CALENDARS_URL, headers: headers(as), body })
  }

  function get(as: TestUser) {
    return app.inject({ method: 'GET', url: `${CALENDARS_URL}/${calendarId}`, headers: headers(as) })
  }

  function put(as: TestUser, body: Record<string, unknown>) {
    return app.inject({ method: 'PUT', url: `${CALENDARS_URL}/${calendarId}`, headers: headers(as), body })
  }

  function remove(as: TestUser, deleteNow = false) {
    const query: Record<string, string> = deleteNow ? { deleteNow: 'true' } : {}
    return app.inject({ method: 'DELETE', url: `${CALENDARS_URL}/${calendarId}`, headers: headers(as), query })
  }

  function leave(as: TestUser) {
    return app.inject({ method: 'POST', url: `${CALENDARS_URL}/${calendarId}/${CALENDAR_ROUTE.LEAVE}`, headers: headers(as) })
  }
})
