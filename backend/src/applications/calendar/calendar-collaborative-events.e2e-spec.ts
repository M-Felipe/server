import { NestFastifyApplication } from '@nestjs/platform-fastify'
import { randomUUID } from 'node:crypto'
import { appBootstrap } from '../../app.bootstrap.js'
import { AuthManager } from '../../authentication/auth.service.js'
import { USER_PERMISSION, USER_PERMS_SEP, USER_ROLE } from '../users/constants/user.js'
import type { CreateUserDto } from '../users/dto/create-or-update-user.dto.js'
import type { DeleteUserDto } from '../users/dto/delete-user.dto.js'
import type { UserModel } from '../users/models/user.model.js'
import { AdminUsersManager } from '../users/services/admin-users-manager.service.js'
import { generateUserTest } from '../users/utils/test.js'
import { CALENDAR_ROLE } from './constants/calendar.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import { CalendarMembersQueries } from './services/calendar-members-queries.service.js'
import { CalendarQueries } from './services/calendar-queries.service.js'

const CALENDARS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.CALENDARS}`
const EVENTS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.EVENTS}`
const WINDOW = { from: '2027-03-01T00:00:00.000Z', to: '2027-04-01T00:00:00.000Z' }
const MASKED_KEYS = [
  'id',
  'calendarId',
  'calendarName',
  'calendarColor',
  'startAt',
  'endAt',
  'allDay',
  'busyStatus',
  'masked',
  'canEdit',
  'canDelete'
].sort()

interface TestUser {
  user: UserModel
  token: string
}

describe('Collaborative calendar events (e2e)', () => {
  let app: NestFastifyApplication
  let authManager: AuthManager
  let adminUsersManager: AdminUsersManager
  let membersQueries: CalendarMembersQueries
  let eventQueries: CalendarQueries
  let manager: TestUser
  let editor: TestUser
  let editorAll: TestUser
  let viewer: TestUser
  let freeBusy: TestUser
  let outsider: TestUser
  let admin: TestUser
  let guest: TestUser
  let calendarId: number
  let otherCalendarId: number
  let editorEventId: number
  let personalEventId: number

  const namePrefix = `calendar-events-e2e-${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const secret = `${namePrefix}-secret`
  const createdCalendarIds: number[] = []
  const createdUsers: UserModel[] = []

  beforeAll(async () => {
    app = await appBootstrap()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
    authManager = app.get(AuthManager)
    adminUsersManager = app.get(AdminUsersManager)
    membersQueries = app.get(CalendarMembersQueries)
    eventQueries = app.get(CalendarQueries)

    // Every account is created before the first request: the member whitelists are cached.
    manager = await createTestUser([USER_PERMISSION.CALENDAR, USER_PERMISSION.CALENDAR_ADMIN].join(USER_PERMS_SEP))
    editor = await createTestUser(USER_PERMISSION.CALENDAR)
    editorAll = await createTestUser([USER_PERMISSION.CALENDAR, USER_PERMISSION.CALENDAR_EDIT_ALL].join(USER_PERMS_SEP))
    viewer = await createTestUser(USER_PERMISSION.CALENDAR)
    freeBusy = await createTestUser(USER_PERMISSION.CALENDAR)
    outsider = await createTestUser(USER_PERMISSION.CALENDAR)
    admin = await createTestUser('', USER_ROLE.ADMINISTRATOR)
    guest = await createTestUser(USER_PERMISSION.CALENDAR, USER_ROLE.GUEST)

    calendarId = await createCalendar(namePrefix, [
      { userId: manager.user.id, role: CALENDAR_ROLE.MANAGER },
      { userId: editor.user.id, role: CALENDAR_ROLE.EDITOR },
      { userId: editorAll.user.id, role: CALENDAR_ROLE.EDITOR },
      { userId: viewer.user.id, role: CALENDAR_ROLE.VIEWER },
      { userId: freeBusy.user.id, role: CALENDAR_ROLE.FREE_BUSY }
    ])
    otherCalendarId = await createCalendar(`${namePrefix}-other`, [{ userId: manager.user.id, role: CALENDAR_ROLE.MANAGER }])
  })

  afterAll(async () => {
    // The events and members are removed by cascade with their calendar, the personal events with their owner.
    for (const id of createdCalendarIds) {
      await membersQueries.deleteNow(id)
    }
    for (const user of createdUsers) {
      await adminUsersManager.deleteUserOrGuest(user.id, user.login, { deleteSpace: true } satisfies DeleteUserDto)
    }
    await app.close()
  })

  it('should let an editor create an event without owner', async () => {
    const res = await create(editor, {
      calendarId,
      title: secret,
      description: secret,
      location: secret,
      meetingUrl: 'https://meet.example.com/secret',
      ...slot('2027-03-10', '09:00', '10:00')
    })
    expect(res.statusCode).toEqual(201)
    editorEventId = res.json().id
    expect(res.json()).toMatchObject({
      calendarId,
      calendarName: namePrefix,
      calendarColor: '#1c68b0',
      role: CALENDAR_ROLE.EDITOR,
      scope: 'collaborative',
      masked: false,
      busyStatus: 'busy',
      canEdit: true,
      canDelete: true,
      createdBy: { id: editor.user.id, login: editor.user.login, fullName: editor.user.fullName }
    })
    expect(await eventQueries.findById(editorEventId)).toMatchObject({
      ownerId: null,
      calendarId,
      createdByUserId: editor.user.id,
      updatedByUserId: editor.user.id
    })
  })

  it('should forbid the creation to a viewer and a free/busy member, and hide the calendar from non members', async () => {
    const body = { calendarId, title: 'x', ...slot('2027-03-11', '09:00', '10:00') }
    for (const as of [viewer, freeBusy]) {
      expect((await create(as, body)).statusCode).toEqual(403)
    }
    for (const as of [outsider, admin, guest]) {
      expect((await create(as, body)).statusCode).toEqual(404)
    }
    expect((await create(editor, { ...body, calendarId: 2_147_483_647 })).statusCode).toEqual(404)
    expect((await create(editor, { ...body, calendarId: otherCalendarId })).statusCode).toEqual(404)
  })

  it('should warn about the conflicts of every calendar of the user', async () => {
    const overlapping = { title: 'overlap', ...slot('2027-03-10', '09:30', '10:30') }
    const warned = await create(editor, overlapping)
    expect(warned.statusCode).toEqual(409)
    expect(warned.json().conflicts.map((c: { id: number }) => c.id)).toEqual([editorEventId])
    const personal = await create(editor, { ...overlapping, ignoreConflicts: true })
    expect(personal.statusCode).toEqual(201)
    personalEventId = personal.json().id

    const res = await create(editor, { ...overlapping, calendarId })
    expect(res.statusCode).toEqual(409)
    expect(res.json().conflicts.map((c: { id: number }) => c.id)).toEqual([editorEventId, personalEventId])

    // The manager is a member of both calendars, but not the owner of the personal event of the editor.
    const elsewhere = await create(manager, { ...overlapping, calendarId: otherCalendarId })
    expect(elsewhere.statusCode).toEqual(409)
    expect(elsewhere.json().conflicts.map((c: { id: number }) => c.id)).toEqual([editorEventId])
    expect((await create(manager, { ...overlapping, calendarId: otherCalendarId, ignoreConflicts: true })).statusCode).toEqual(201)
  })

  it('should let an editor update and delete their own event', async () => {
    const updated = await patch(editor, editorEventId, { calendarId, description: `${secret}-updated` })
    expect(updated.statusCode).toEqual(200)
    expect(updated.json()).toMatchObject({ description: `${secret}-updated`, calendarId })

    const own = await createEventAs(editor, '2027-03-12')
    expect((await remove(editor, own)).statusCode).toEqual(204)
    expect(await eventQueries.findById(own)).toBeUndefined()
  })

  it('should not let an editor without calendar_edit_all change the event of someone else', async () => {
    const id = await createEventAs(manager, '2027-03-13')
    expect((await get(editor, id)).json()).toMatchObject({ canEdit: false, canDelete: false })
    expect((await patch(editor, id, { title: 'x' })).statusCode).toEqual(403)
    expect((await remove(editor, id)).statusCode).toEqual(403)
    expect((await get(manager, id)).statusCode).toEqual(200)
  })

  it('should let an editor with calendar_edit_all and a manager change the event of someone else', async () => {
    for (const [index, as] of [editorAll, manager].entries()) {
      const id = await createEventAs(editor, `2027-03-1${4 + index}`)
      expect((await get(as, id)).json()).toMatchObject({ canEdit: true, canDelete: true })
      const res = await patch(as, id, { title: 'taken over' })
      expect(res.statusCode).toEqual(200)
      expect(res.json()).toMatchObject({ title: 'taken over', createdBy: { id: editor.user.id } })
      expect(await eventQueries.findById(id)).toMatchObject({ createdByUserId: editor.user.id, updatedByUserId: as.user.id })
      expect((await remove(as, id)).statusCode).toEqual(204)
    }
  })

  it('should give a viewer a read only access', async () => {
    const res = await get(viewer, editorEventId)
    expect(res.statusCode).toEqual(200)
    expect(res.json()).toMatchObject({ title: secret, role: CALENDAR_ROLE.VIEWER, canEdit: false, canDelete: false })
    expect((await patch(viewer, editorEventId, { title: 'x' })).statusCode).toEqual(403)
    expect((await remove(viewer, editorEventId)).statusCode).toEqual(403)
  })

  it('should only give the occupied slots to a free/busy member', async () => {
    const res = await list(freeBusy, `${calendarId}`)
    expect(res.statusCode).toEqual(200)
    const events = res.json()
    expect(events.length).toBeGreaterThan(0)
    for (const event of events) {
      expect(Object.keys(event).sort()).toEqual(MASKED_KEYS)
      expect(event).toMatchObject({ calendarId, calendarName: namePrefix, masked: true, canEdit: false, canDelete: false })
    }
    for (const value of [secret, 'meet.example.com', editor.user.login]) {
      expect(res.body).not.toContain(value)
    }

    for (const response of [
      await get(freeBusy, editorEventId),
      await patch(freeBusy, editorEventId, { title: 'x' }),
      await remove(freeBusy, editorEventId)
    ]) {
      expect(response.statusCode).toEqual(404)
    }
  })

  it('should hide the content from non members, administrators included', async () => {
    for (const as of [outsider, admin]) {
      for (const response of [await get(as, editorEventId), await patch(as, editorEventId, { title: 'x' }), await remove(as, editorEventId)]) {
        expect(response.statusCode).toEqual(404)
      }
      expect((await list(as, `${calendarId}`)).statusCode).toEqual(404)
      expect((await list(as)).json()).toEqual([])
    }
  })

  it('should list the requested sources only', async () => {
    const all = await list(editor, `personal,${calendarId}`)
    expect(all.statusCode).toEqual(200)
    const ids = all.json().map((event: { id: number }) => event.id)
    expect(ids).toEqual(expect.arrayContaining([editorEventId, personalEventId]))
    const order = all.json().map((event: { startAt: string; id: number }) => [event.startAt, event.id])
    expect(order).toEqual([...order].sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]))

    const personal = await list(editor)
    expect(personal.json().map((event: { id: number }) => event.id)).toEqual([personalEventId])
    expect(personal.json()[0]).toMatchObject({ calendarId: null, role: null, scope: 'personal', createdBy: null, masked: false })
    expect((await list(editor, 'personal')).json()).toEqual(personal.json())

    const shared = await list(editor, `${calendarId}`)
    expect(shared.json().map((event: { id: number }) => event.id)).not.toContain(personalEventId)

    expect((await list(editor, `${calendarId},${otherCalendarId}`)).statusCode).toEqual(404)
    expect((await list(editor, `${calendarId},2147483647`)).statusCode).toEqual(404)
    expect((await list(editor, 'abc')).statusCode).toEqual(400)
    expect((await list(editor, '')).statusCode).toEqual(400)
  })

  it('should not move an event to another calendar', async () => {
    for (const body of [{ calendarId: otherCalendarId }, { calendarId: otherCalendarId, title: 'x' }, { calendarId: null, title: 'x' }]) {
      expect((await patch(manager, editorEventId, body)).statusCode).toEqual(400)
    }
    expect((await patch(editor, personalEventId, { calendarId, title: 'x' })).statusCode).toEqual(400)
    expect(await eventQueries.findById(editorEventId)).toMatchObject({ calendarId, ownerId: null })
  })

  it('should remove the access to the events of a disabled calendar', async () => {
    await membersQueries.disableCalendar(calendarId, manager.user.id)
    for (const as of [manager, editor]) {
      expect((await get(as, editorEventId)).statusCode).toEqual(404)
      expect((await patch(as, editorEventId, { title: 'x' })).statusCode).toEqual(404)
      expect((await remove(as, editorEventId)).statusCode).toEqual(404)
    }
    expect((await list(editor, `${calendarId}`)).statusCode).toEqual(404)
    // Listed to its manager, who can enable it again, but without any event.
    const listed = await list(manager, `${calendarId}`)
    expect([listed.statusCode, listed.json()]).toEqual([200, []])
    expect((await create(manager, { calendarId, title: 'x', ...slot('2027-03-20', '09:00', '10:00') })).statusCode).toEqual(404)
    expect(await eventQueries.findById(editorEventId)).toBeDefined()
  })

  /* Helpers */

  async function createTestUser(permissions: string, role: USER_ROLE = USER_ROLE.USER): Promise<TestUser> {
    const { applications: _applications, ...base } = generateUserTest(false)
    const user = await adminUsersManager.createUserOrGuest({ ...base, permissions } as CreateUserDto, role)
    createdUsers.push(user)
    return { user, token: (await authManager.getTokens(user)).access }
  }

  async function createCalendar(name: string, members: { userId: number; role: number }[]): Promise<number> {
    const res = await app.inject({ method: 'POST', url: CALENDARS_URL, headers: headers(manager), body: { name, members } })
    expect(res.statusCode).toEqual(201)
    createdCalendarIds.push(res.json().id)
    return res.json().id
  }

  function slot(day: string, from: string, to: string) {
    return { startAt: `${day}T${from}:00.000Z`, endAt: `${day}T${to}:00.000Z` }
  }

  function headers({ token }: TestUser) {
    return { authorization: `Bearer ${token}` }
  }

  function create(as: TestUser, body: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: EVENTS_URL, headers: headers(as), body })
  }

  async function createEventAs(as: TestUser, day: string): Promise<number> {
    const res = await create(as, { calendarId, title: `${namePrefix}-event`, ...slot(day, '09:00', '10:00') })
    expect(res.statusCode).toEqual(201)
    return res.json().id
  }

  function get(as: TestUser, id: number) {
    return app.inject({ method: 'GET', url: `${EVENTS_URL}/${id}`, headers: headers(as) })
  }

  function list(as: TestUser, calendarIds?: string) {
    const query: Record<string, string> = calendarIds === undefined ? { ...WINDOW } : { ...WINDOW, calendarIds }
    return app.inject({ method: 'GET', url: EVENTS_URL, headers: headers(as), query })
  }

  function patch(as: TestUser, id: number, body: Record<string, unknown>) {
    return app.inject({ method: 'PATCH', url: `${EVENTS_URL}/${id}`, headers: headers(as), body })
  }

  function remove(as: TestUser, id: number) {
    return app.inject({ method: 'DELETE', url: `${EVENTS_URL}/${id}`, headers: headers(as) })
  }
})
