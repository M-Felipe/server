import { NestFastifyApplication } from '@nestjs/platform-fastify'
import { randomUUID } from 'node:crypto'
import { appBootstrap } from '../../app.bootstrap.js'
import { AuthManager } from '../../authentication/auth.service.js'
import { NOTIFICATION_APP, NOTIFICATION_APP_EVENT } from '../notifications/constants/notifications.js'
import { NotificationsManager } from '../notifications/services/notifications-manager.service.js'
import { GROUP_VISIBILITY } from '../users/constants/group.js'
import { USER_PERMISSION, USER_PERMS_SEP, USER_ROLE } from '../users/constants/user.js'
import type { CreateOrUpdateGroupDto } from '../users/dto/create-or-update-group.dto.js'
import type { CreateUserDto } from '../users/dto/create-or-update-user.dto.js'
import type { DeleteUserDto } from '../users/dto/delete-user.dto.js'
import type { UserModel } from '../users/models/user.model.js'
import { AdminUsersManager } from '../users/services/admin-users-manager.service.js'
import { generateUserTest } from '../users/utils/test.js'
import { CALENDAR_ROLE } from './constants/calendar.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import { CalendarMembersQueries } from './services/calendar-members-queries.service.js'

const CALENDARS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.CALENDARS}`
const EVENTS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.EVENTS}`
const PREFERENCES_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.PREFERENCES}`
const events = NOTIFICATION_APP_EVENT.CALENDAR

interface TestUser {
  user: UserModel
  token: string
}

describe('Calendar notifications (e2e)', () => {
  let app: NestFastifyApplication
  let authManager: AuthManager
  let adminUsersManager: AdminUsersManager
  let notificationsManager: NotificationsManager
  let membersQueries: CalendarMembersQueries
  let createSpy: ReturnType<typeof vi.spyOn<NotificationsManager, 'create'>>
  let manager: TestUser
  let editor: TestUser
  let viewer: TestUser
  let freeBusy: TestUser
  let groupUser: TestUser
  let subGroupUser: TestUser
  let newcomer: TestUser
  let noPermission: TestUser
  let permittedByGroup: TestUser
  let guest: TestUser
  let admin: TestUser
  let permissionGroupId: number
  let restrictedCalendarId: number
  let groupId: number
  let subGroupId: number
  let calendarId: number
  let eventId: number

  const namePrefix = `calendar-notif-e2e-${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const createdUsers: TestUser[] = []

  beforeAll(async () => {
    app = await appBootstrap()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
    authManager = app.get(AuthManager)
    adminUsersManager = app.get(AdminUsersManager)
    notificationsManager = app.get(NotificationsManager)
    membersQueries = app.get(CalendarMembersQueries)
    createSpy = vi.spyOn(notificationsManager, 'create')

    // Every account and group is created before the first request: the member whitelists are cached.
    manager = await createTestUser([USER_PERMISSION.CALENDAR, USER_PERMISSION.CALENDAR_ADMIN].join(USER_PERMS_SEP))
    editor = await createTestUser()
    viewer = await createTestUser()
    freeBusy = await createTestUser()
    groupUser = await createTestUser()
    subGroupUser = await createTestUser()
    newcomer = await createTestUser()
    groupId = await createGroup('group')
    subGroupId = await createGroup('sub-group', groupId)
    await adminUsersManager.addUsersToGroup(groupId, [groupUser.user.id])
    await adminUsersManager.addUsersToGroup(subGroupId, [subGroupUser.user.id])
    // Without any permission of their own: what they receive depends on their groups and role only.
    noPermission = await createTestUser('')
    permittedByGroup = await createTestUser('')
    // a guest can only be added by their managers
    guest = await createTestUser('', USER_ROLE.GUEST, [manager.user.id])
    admin = await createTestUser('', USER_ROLE.ADMINISTRATOR)
    permissionGroupId = await createGroup('permission-group', undefined, USER_PERMISSION.CALENDAR)
    await adminUsersManager.addUsersToGroup(permissionGroupId, [permittedByGroup.user.id])
  })

  afterAll(async () => {
    for (const id of [calendarId, restrictedCalendarId]) {
      if (id) await membersQueries.deleteNow(id)
    }
    for (const id of [permissionGroupId, subGroupId, groupId]) {
      if (id) await adminUsersManager.deleteGroup(id)
    }
    // The notifications are removed by cascade with their recipients.
    for (const { user } of createdUsers) {
      await adminUsersManager.deleteUserOrGuest(user.id, user.login, { deleteSpace: true } satisfies DeleteUserDto)
    }
    await app.close()
  })

  it('should notify the members of a new calendar, without the actor nor the members of a sub group', async () => {
    const res = await inject(manager, 'POST', CALENDARS_URL, {
      name: namePrefix,
      members: [
        { userId: manager.user.id, role: CALENDAR_ROLE.MANAGER },
        { userId: editor.user.id, role: CALENDAR_ROLE.EDITOR },
        { userId: viewer.user.id, role: CALENDAR_ROLE.VIEWER },
        { userId: freeBusy.user.id, role: CALENDAR_ROLE.FREE_BUSY },
        { groupId, role: CALENDAR_ROLE.VIEWER }
      ]
    })
    expect(res.statusCode).toEqual(201)
    calendarId = res.json().id
    // the access rule the recipients follow: a sub group gives no access
    expect((await inject(subGroupUser, 'GET', `${CALENDARS_URL}/${calendarId}`)).statusCode).toEqual(404)

    const [notification] = (await expectNotified({ [events.calendar_member_added]: [editor, viewer, freeBusy, groupUser] }))[editor.user.id]
    expect(notification.fromUser).toMatchObject({ id: manager.user.id })
    expect(notification.content).toEqual({
      app: NOTIFICATION_APP.CALENDAR,
      event: events.calendar_member_added,
      element: namePrefix,
      url: `calendar?calendarId=${calendarId}`,
      calendarId,
      calendarName: namePrefix,
      role: CALENDAR_ROLE.EDITOR,
      actor: { id: manager.user.id, login: manager.user.login, fullName: manager.user.fullName }
    })
  })

  it('should notify an event to every reader on request, without the actor nor the free/busy members', async () => {
    eventId = await createEvent('2027-05-10', { notifyMembers: true })
    const received = await expectNotified({ [events.calendar_event_created]: [manager, viewer, groupUser] })
    expect(received[viewer.user.id][0].content).toMatchObject({
      calendarId,
      eventId,
      eventTitle: namePrefix,
      startAt: '2027-05-10T09:00:00.000Z',
      url: `calendar?calendarId=${calendarId}&eventId=${eventId}&date=2027-05-10`
    })
  })

  it('should notify nobody when no member asked for the events', async () => {
    const id = await createEvent('2027-05-11')
    expect((await inject(editor, 'PATCH', `${EVENTS_URL}/${id}`, { title: 'moved' })).statusCode).toEqual(200)
    expect((await inject(editor, 'DELETE', `${EVENTS_URL}/${id}`)).statusCode).toEqual(204)
    await expectNotified({})
  })

  it('should notify the members who enabled the preference, only of material changes', async () => {
    for (const as of [viewer, freeBusy, editor]) {
      const res = await inject(as, 'PUT', PREFERENCES_URL, { sourceKey: `cal:${calendarId}`, notifyOnEvents: true })
      expect(res.statusCode).toEqual(200)
    }
    const id = await createEvent('2027-05-12')
    await expectNotified({ [events.calendar_event_created]: [viewer] })

    await patchEvent(id, { description: 'cosmetic', busyStatus: 'free' })
    await patchEvent(id, { title: namePrefix })
    await patchEvent(id, { title: 'silent', notifyMembers: false })
    await expectNotified({})

    await patchEvent(id, { location: 'Room 2' })
    await expectNotified({ [events.calendar_event_updated]: [viewer] })
    await patchEvent(id, { description: 'announced', notifyMembers: true })
    await expectNotified({ [events.calendar_event_updated]: [manager, viewer, groupUser] })

    expect((await inject(editor, 'DELETE', `${EVENTS_URL}/${id}`)).statusCode).toEqual(204)
    const received = await expectNotified({ [events.calendar_event_deleted]: [viewer] })
    expect(received[viewer.user.id][0].content).toMatchObject({ eventTitle: 'silent', startAt: '2027-05-12T09:00:00.000Z' })
  })

  it('should follow notifyMembers on a deletion', async () => {
    expect((await inject(editor, 'DELETE', `${EVENTS_URL}/${eventId}?notifyMembers=false`)).statusCode).toEqual(204)
    await expectNotified({})
    const id = await createEvent('2027-05-13', { notifyMembers: false })
    expect((await inject(editor, 'DELETE', `${EVENTS_URL}/${id}?notifyMembers=true`)).statusCode).toEqual(204)
    await expectNotified({ [events.calendar_event_deleted]: [manager, viewer, groupUser] })
  })

  it('should not notify the events of a personal calendar', async () => {
    const body = { title: 'personal', ...slot('2027-05-14'), notifyMembers: true }
    expect((await inject(editor, 'POST', EVENTS_URL, body)).statusCode).toEqual(201)
    await expectNotified({})
  })

  it('should notify the added, removed and updated members', async () => {
    const res = await inject(manager, 'PUT', `${CALENDARS_URL}/${calendarId}`, {
      members: [
        { userId: manager.user.id, role: CALENDAR_ROLE.MANAGER },
        { userId: editor.user.id, role: CALENDAR_ROLE.VIEWER },
        { userId: freeBusy.user.id, role: CALENDAR_ROLE.FREE_BUSY },
        { userId: newcomer.user.id, role: CALENDAR_ROLE.EDITOR },
        { groupId, role: CALENDAR_ROLE.VIEWER }
      ]
    })
    expect(res.statusCode).toEqual(200)
    await expectNotified({
      [events.calendar_member_added]: [newcomer],
      [events.calendar_member_role_updated]: [editor],
      [events.calendar_member_removed]: [viewer]
    })
  })

  it('should notify the members of the deletion of the calendar once', async () => {
    expect((await inject(manager, 'DELETE', `${CALENDARS_URL}/${calendarId}`)).statusCode).toEqual(204)
    await expectNotified({ [events.calendar_deleted]: [editor, freeBusy, newcomer, groupUser] })
    expect((await inject(manager, 'DELETE', `${CALENDARS_URL}/${calendarId}`)).statusCode).toEqual(204)
    await expectNotified({})
  })

  it('should only notify the members who have the calendar permission', async () => {
    // one more member through the group of the calendar, without the permission
    await adminUsersManager.addUsersToGroup(groupId, [noPermission.user.id])
    const res = await inject(manager, 'POST', CALENDARS_URL, {
      name: `${namePrefix}-restricted`,
      members: [
        { userId: manager.user.id, role: CALENDAR_ROLE.MANAGER },
        { userId: permittedByGroup.user.id, role: CALENDAR_ROLE.VIEWER },
        { userId: guest.user.id, role: CALENDAR_ROLE.VIEWER },
        { userId: admin.user.id, role: CALENDAR_ROLE.VIEWER },
        { groupId, role: CALENDAR_ROLE.VIEWER }
      ]
    })
    expect(res.statusCode).toEqual(201)
    restrictedCalendarId = res.json().id
    const permitted = [permittedByGroup, guest, admin, groupUser]
    await expectNotified({ [events.calendar_member_added]: permitted })

    const body = { calendarId: restrictedCalendarId, title: namePrefix, ...slot('2027-05-20'), notifyMembers: true }
    expect((await inject(manager, 'POST', EVENTS_URL, body)).statusCode).toEqual(201)
    await expectNotified({ [events.calendar_event_created]: permitted })

    expect((await inject(manager, 'DELETE', `${CALENDARS_URL}/${restrictedCalendarId}`)).statusCode).toEqual(204)
    await expectNotified({ [events.calendar_deleted]: permitted })
  })

  /* Helpers */

  /*
    Checks who got which notification since the last call, then clears them. The calls are complete when the response
    is sent; only their storage is asynchronous.
  */
  async function expectNotified(expected: Record<string, TestUser[]>) {
    const ids = (users: TestUser[]) => users.map(({ user }) => user.id).sort((a, b) => a - b)
    const asked: Record<string, number[]> = {}
    for (const [userIds, content] of createSpy.mock.calls) {
      asked[content.event] = [...(asked[content.event] ?? []), ...(userIds as number[])].sort((a, b) => a - b)
    }
    expect(asked).toEqual(Object.fromEntries(Object.entries(expected).map(([event, users]) => [event, ids(users)])))

    const received = await vi.waitFor(async () => {
      const lists: Record<number, Awaited<ReturnType<NotificationsManager['list']>>> = {}
      for (const { user } of createdUsers) {
        lists[user.id] = await notificationsManager.list(user)
        const stored = Object.entries(expected).flatMap(([event, users]) => (users.some((u) => u.user.id === user.id) ? [event] : []))
        expect(lists[user.id].map((n) => n.content.event)).toEqual(stored)
      }
      return lists
    })
    for (const { user } of createdUsers) {
      await notificationsManager.delete(user)
    }
    createSpy.mockClear()
    return received
  }

  async function createTestUser(
    permissions: string = USER_PERMISSION.CALENDAR,
    role: USER_ROLE = USER_ROLE.USER,
    managers?: number[]
  ): Promise<TestUser> {
    const { applications: _applications, ...base } = generateUserTest(false)
    const user = await adminUsersManager.createUserOrGuest({ ...base, permissions, managers } as CreateUserDto, role)
    const testUser = { user, token: (await authManager.getTokens(user)).access }
    createdUsers.push(testUser)
    return testUser
  }

  async function createGroup(suffix: string, parentId?: number, permissions?: string): Promise<number> {
    const dto = { name: `${namePrefix}-${suffix}`, visibility: GROUP_VISIBILITY.VISIBLE, parentId, permissions }
    return (await adminUsersManager.createGroup(dto as CreateOrUpdateGroupDto)).id
  }

  function slot(day: string) {
    return { startAt: `${day}T09:00:00.000Z`, endAt: `${day}T10:00:00.000Z` }
  }

  async function createEvent(day: string, extra: Record<string, unknown> = {}): Promise<number> {
    const res = await inject(editor, 'POST', EVENTS_URL, { calendarId, title: namePrefix, ...slot(day), ...extra })
    expect(res.statusCode).toEqual(201)
    return res.json().id
  }

  async function patchEvent(id: number, body: Record<string, unknown>) {
    expect((await inject(editor, 'PATCH', `${EVENTS_URL}/${id}`, body)).statusCode).toEqual(200)
  }

  function inject({ token }: TestUser, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: Record<string, unknown>) {
    return app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, body })
  }
})
