import { NestFastifyApplication } from '@nestjs/platform-fastify'
import { randomUUID } from 'node:crypto'
import { appBootstrap } from '../../app.bootstrap.js'
import { AuthManager } from '../../authentication/auth.service.js'
import type { TokenResponseDto } from '../../authentication/dto/token-response.dto.js'
import { dbCheckConnection } from '../../infrastructure/database/utils.js'
import { USER_PERMISSION, USER_PERMS_SEP, USER_ROLE } from '../users/constants/user.js'
import type { CreateUserDto } from '../users/dto/create-or-update-user.dto.js'
import type { DeleteUserDto } from '../users/dto/delete-user.dto.js'
import { UserModel } from '../users/models/user.model.js'
import { AdminUsersManager } from '../users/services/admin-users-manager.service.js'
import { UsersQueries } from '../users/services/users-queries.service.js'
import { generateUserTest } from '../users/utils/test.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import { CalendarQueries } from './services/calendar-queries.service.js'

const EXISTING_USER_LOGIN = 'sync-in'
const CALENDARS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.CALENDARS}`
const EVENTS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.EVENTS}`

describe('Calendar (e2e)', () => {
  let app: NestFastifyApplication
  let authManager: AuthManager
  let adminUsersManager: AdminUsersManager
  let usersQueries: UsersQueries
  let calendarQueries: CalendarQueries
  let userTest: UserModel
  let adminTest: UserModel
  let tokens: TokenResponseDto
  let adminTokens: TokenResponseDto
  let timedEventId: number

  const titlePrefix = `calendar-e2e-${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const createdEventIds: number[] = []
  const createdUsers: UserModel[] = []

  beforeAll(async () => {
    app = await appBootstrap()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
    authManager = app.get<AuthManager>(AuthManager)
    adminUsersManager = app.get<AdminUsersManager>(AdminUsersManager)
    usersQueries = app.get<UsersQueries>(UsersQueries)
    calendarQueries = app.get<CalendarQueries>(CalendarQueries)

    const existing = await usersQueries.from(undefined, EXISTING_USER_LOGIN)
    if (!existing) {
      throw new Error(`Unable to load the existing test user (${EXISTING_USER_LOGIN})`)
    }
    userTest = new UserModel(existing)
    tokens = await authManager.getTokens(userTest)

    const { applications: _applications, ...adminBase } = generateUserTest(false)
    adminTest = await adminUsersManager.createUserOrGuest(
      { ...adminBase, permissions: Object.values(USER_PERMISSION).join(USER_PERMS_SEP) } as CreateUserDto,
      USER_ROLE.ADMINISTRATOR
    )
    adminTokens = await authManager.getTokens(adminTest)
  })

  afterAll(async () => {
    for (const id of createdEventIds) {
      await app.inject({ method: 'DELETE', url: `${EVENTS_URL}/${id}`, headers: authHeader(tokens.access) })
    }
    // Deleting a user cascades to its events; any user left by a failed test is removed here.
    for (const user of [...createdUsers]) {
      await deleteTestUser(user)
    }
    if (adminTest?.id) {
      await expect(
        adminUsersManager.deleteUserOrGuest(adminTest.id, adminTest.login, { deleteSpace: true } satisfies DeleteUserDto)
      ).resolves.not.toThrow()
    }
    await app.close()
  })

  it('should be defined', () => {
    expect(authManager).toBeDefined()
    expect(adminUsersManager).toBeDefined()
    expect(usersQueries).toBeDefined()
    expect(calendarQueries).toBeDefined()
    expect(userTest.id).toBeDefined()
    expect(adminTest.id).toBeDefined()
    expect(adminTest.isAdmin).toBe(true)
  })

  it('should get the database connection', async () => {
    expect(await dbCheckConnection(app)).toBe(true)
  })

  it(`GET ${CALENDARS_URL} => 200 (personal calendar)`, async () => {
    const res = await getCalendars(tokens.access)
    expect(res.statusCode).toEqual(200)
    expect(res.json()).toEqual([
      {
        id: 'personal',
        scope: 'personal',
        name: 'Personal',
        canCreate: true,
        isManager: false
      }
    ])
  })

  it(`POST ${EVENTS_URL} => 201 (personal event owned by the user)`, async () => {
    const content = await createTrackedEvent({
      title: `${titlePrefix}-timed`,
      description: 'Team sync',
      location: 'Room 1',
      meetingUrl: 'https://meet.example.com/room-1',
      startAt: '2026-03-10T09:00:00.000Z',
      endAt: '2026-03-10T10:30:00.000Z'
    })
    expect(content).toMatchObject({
      title: `${titlePrefix}-timed`,
      description: 'Team sync',
      location: 'Room 1',
      meetingUrl: 'https://meet.example.com/room-1',
      allDay: false,
      scope: 'personal',
      canEdit: true,
      canDelete: true
    })
    expect(content.startAt).toBe('2026-03-10T09:00:00.000Z')
    expect(content.endAt).toBe('2026-03-10T10:30:00.000Z')
    expect(typeof content.createdAt).toBe('string')
    expect(Number.isNaN(Date.parse(content.createdAt))).toBe(false)
    // Ownership is not exposed by the API: verify the stored row directly.
    const row = await calendarQueries.findPersonalById(userTest.id, content.id)
    expect(row).toBeDefined()
    expect(row).toMatchObject({
      ownerId: userTest.id,
      spaceId: null,
      createdByUserId: userTest.id,
      updatedByUserId: userTest.id
    })
    timedEventId = content.id
  })

  it(`GET ${EVENTS_URL}?from&to => 200 (lists events overlapping the window)`, async () => {
    const inside = await getEvents(tokens.access, '2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.000Z')
    expect(inside.statusCode).toEqual(200)
    expect(inside.json().map((event: { id: number }) => event.id)).toContain(timedEventId)

    const outside = await getEvents(tokens.access, '2026-04-01T00:00:00.000Z', '2026-04-30T23:59:59.000Z')
    expect(outside.statusCode).toEqual(200)
    expect(outside.json().map((event: { id: number }) => event.id)).not.toContain(timedEventId)
  })

  it(`GET ${EVENTS_URL}/:id => 200`, async () => {
    const res = await getEvent(tokens.access, timedEventId)
    expect(res.statusCode).toEqual(200)
    expect(res.json()).toMatchObject({ id: timedEventId, title: `${titlePrefix}-timed`, allDay: false })
  })

  it(`PATCH ${EVENTS_URL}/:id => 200 (partial update keeps the range)`, async () => {
    const updatedTitle = `${titlePrefix}-timed-updated`
    const res = await patchEvent(tokens.access, timedEventId, { title: updatedTitle })
    expect(res.statusCode).toEqual(200)
    expect(res.json()).toMatchObject({
      id: timedEventId,
      title: updatedTitle,
      startAt: '2026-03-10T09:00:00.000Z',
      endAt: '2026-03-10T10:30:00.000Z',
      allDay: false,
      scope: 'personal'
    })
    const row = await calendarQueries.findPersonalById(userTest.id, timedEventId)
    expect(row).toMatchObject({ title: updatedTitle, updatedByUserId: userTest.id })
  })

  it(`DELETE ${EVENTS_URL}/:id => 204`, async () => {
    const res = await deleteEvent(tokens.access, timedEventId)
    expect(res.statusCode).toEqual(204)
    expect(res.body).toBe('')
    removeTrackedEvent(timedEventId)
    const after = await getEvent(tokens.access, timedEventId)
    expect(after.statusCode).toEqual(404)
  })

  it('does not expose a personal event to another user, even an administrator', async () => {
    const content = await createTrackedEvent({
      title: `${titlePrefix}-private`,
      startAt: '2026-03-12T09:00:00.000Z',
      endAt: '2026-03-12T10:00:00.000Z'
    })
    const id = content.id

    expect(adminTest.id).not.toBe(userTest.id)
    expect((await getEvent(adminTokens.access, id)).statusCode).toEqual(404)
    expect((await patchEvent(adminTokens.access, id, { title: `${titlePrefix}-hijacked` })).statusCode).toEqual(404)
    expect((await deleteEvent(adminTokens.access, id)).statusCode).toEqual(404)

    const adminList = await getEvents(adminTokens.access, '2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.000Z')
    expect(adminList.statusCode).toEqual(200)
    expect(adminList.json().map((event: { id: number }) => event.id)).not.toContain(id)

    // The failed attempts must not have modified or deleted the owner's event.
    expect((await getEvent(tokens.access, id)).statusCode).toEqual(200)
    expect((await deleteEvent(tokens.access, id)).statusCode).toEqual(204)
    removeTrackedEvent(id)
  })

  it('normalizes a single-day all-day event to UTC midnight with an exclusive next-day end', async () => {
    const content = await createTrackedEvent({
      title: `${titlePrefix}-all-day-single`,
      startAt: '2026-05-20T00:00:00.000Z',
      endAt: '2026-05-20T23:59:59.000Z',
      allDay: true
    })
    expect(content.allDay).toBe(true)
    expect(content.startAt).toBe('2026-05-20T00:00:00.000Z')
    expect(content.endAt).toBe('2026-05-21T00:00:00.000Z')

    const list = await getEvents(tokens.access, '2026-05-20T00:00:00.000Z', '2026-05-21T00:00:00.000Z')
    expect(list.json().map((event: { id: number }) => event.id)).toContain(content.id)
  })

  it('normalizes a multi-day all-day event to an inclusive UTC range', async () => {
    const content = await createTrackedEvent({
      title: `${titlePrefix}-all-day-range`,
      startAt: '2026-06-01T10:00:00.000Z',
      endAt: '2026-06-03T10:00:00.000Z',
      allDay: true
    })
    expect(content.allDay).toBe(true)
    expect(content.startAt).toBe('2026-06-01T00:00:00.000Z')
    // 1, 2 and 3 June are included: the stored end is the 4th at 00:00Z.
    expect(content.endAt).toBe('2026-06-04T00:00:00.000Z')

    const list = await getEvents(tokens.access, '2026-06-02T00:00:00.000Z', '2026-06-03T00:00:00.000Z')
    expect(list.json().map((event: { id: number }) => event.id)).toContain(content.id)
  })

  it(`POST ${EVENTS_URL} rejects an invalid meetingUrl`, async () => {
    const res = await createEvent({
      title: `${titlePrefix}-invalid-url`,
      meetingUrl: 'ftp://files.example.com/room',
      startAt: '2026-07-01T09:00:00.000Z',
      endAt: '2026-07-01T10:00:00.000Z'
    })
    expect(res.statusCode).toEqual(400)
  })

  it(`POST ${EVENTS_URL} rejects an endAt that is not after startAt`, async () => {
    for (const [startAt, endAt] of [
      ['2026-07-01T10:00:00.000Z', '2026-07-01T10:00:00.000Z'],
      ['2026-07-02T10:00:00.000Z', '2026-07-01T10:00:00.000Z']
    ]) {
      const res = await createEvent({ title: `${titlePrefix}-bad-range`, startAt, endAt })
      expect(res.statusCode).toEqual(400)
    }
  })

  it(`GET ${EVENTS_URL} rejects a window larger than 180 days`, async () => {
    const res = await getEvents(tokens.access, '2026-01-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z')
    expect(res.statusCode).toEqual(400)
  })

  it('accepts an all-day event whose start and end are the same date (single-day event)', async () => {
    const content = await createTrackedEvent({
      title: `${titlePrefix}-all-day-same-date`,
      startAt: '2026-08-10T00:00:00.000Z',
      endAt: '2026-08-10T00:00:00.000Z',
      allDay: true
    })
    expect(content.allDay).toBe(true)
    expect(content.startAt).toBe('2026-08-10T00:00:00.000Z')
    expect(content.endAt).toBe('2026-08-11T00:00:00.000Z')
    const row = await calendarQueries.findPersonalById(userTest.id, content.id)
    expect(row?.startAt.toISOString()).toBe('2026-08-10T00:00:00.000Z')
    expect(row?.endAt.toISOString()).toBe('2026-08-11T00:00:00.000Z')
  })

  it('rejects an all-day event whose end date is before the start date', async () => {
    const res = await createEvent({
      title: `${titlePrefix}-all-day-inverted`,
      startAt: '2026-08-11T00:00:00.000Z',
      endAt: '2026-08-10T00:00:00.000Z',
      allDay: true
    })
    expect(res.statusCode).toEqual(400)
  })

  it(`PATCH ${EVENTS_URL}/:id => 200 (all-day: converts a timed event, accepts the same date and re-normalizes)`, async () => {
    const created = await createTrackedEvent({
      title: `${titlePrefix}-patch-all-day`,
      startAt: '2026-09-01T09:00:00.000Z',
      endAt: '2026-09-01T10:00:00.000Z'
    })

    const toAllDay = await patchEvent(tokens.access, created.id, { allDay: true })
    expect(toAllDay.statusCode).toEqual(200)
    expect(toAllDay.json()).toMatchObject({ allDay: true, startAt: '2026-09-01T00:00:00.000Z', endAt: '2026-09-02T00:00:00.000Z' })

    // The same date on both bounds is valid for an all-day event.
    const sameDate = await patchEvent(tokens.access, created.id, { startAt: '2026-09-05T00:00:00.000Z', endAt: '2026-09-05T00:00:00.000Z' })
    expect(sameDate.statusCode).toEqual(200)
    expect(sameDate.json()).toMatchObject({ allDay: true, startAt: '2026-09-05T00:00:00.000Z', endAt: '2026-09-06T00:00:00.000Z' })

    const range = await patchEvent(tokens.access, created.id, { startAt: '2026-09-05T00:00:00.000Z', endAt: '2026-09-07T00:00:00.000Z' })
    expect(range.statusCode).toEqual(200)
    expect(range.json()).toMatchObject({ allDay: true, startAt: '2026-09-05T00:00:00.000Z', endAt: '2026-09-08T00:00:00.000Z' })

    // Re-sending the stored flag or the title must not shift the stored bounds again.
    const unchanged = await patchEvent(tokens.access, created.id, { allDay: true, title: `${titlePrefix}-patch-all-day-renamed` })
    expect(unchanged.statusCode).toEqual(200)
    expect(unchanged.json()).toMatchObject({ startAt: '2026-09-05T00:00:00.000Z', endAt: '2026-09-08T00:00:00.000Z' })
  })

  it(`PATCH ${EVENTS_URL}/:id => 400 (inverted range) and the event is left untouched`, async () => {
    const timed = await createTrackedEvent({
      title: `${titlePrefix}-patch-inverted-timed`,
      startAt: '2026-09-10T09:00:00.000Z',
      endAt: '2026-09-10T10:00:00.000Z'
    })
    for (const body of [
      { startAt: '2026-09-10T12:00:00.000Z', endAt: '2026-09-10T11:00:00.000Z' }, // both provided, inverted
      { endAt: '2026-09-10T09:00:00.000Z' }, // end equal to the stored start
      { startAt: '2026-09-10T10:00:00.000Z' } // start equal to the stored end
    ]) {
      expect((await patchEvent(tokens.access, timed.id, body)).statusCode).toEqual(400)
    }

    const allDay = await createTrackedEvent({
      title: `${titlePrefix}-patch-inverted-all-day`,
      startAt: '2026-09-20T00:00:00.000Z',
      endAt: '2026-09-21T00:00:00.000Z',
      allDay: true
    })
    expect(
      (await patchEvent(tokens.access, allDay.id, { startAt: '2026-09-25T00:00:00.000Z', endAt: '2026-09-22T00:00:00.000Z' })).statusCode
    ).toEqual(400)

    expect((await getEvent(tokens.access, timed.id)).json()).toMatchObject({ startAt: '2026-09-10T09:00:00.000Z', endAt: '2026-09-10T10:00:00.000Z' })
    expect((await getEvent(tokens.access, allDay.id)).json()).toMatchObject({
      startAt: '2026-09-20T00:00:00.000Z',
      endAt: '2026-09-22T00:00:00.000Z'
    })
  })

  it(`PATCH ${EVENTS_URL}/:id => 400 (empty body)`, async () => {
    const created = await createTrackedEvent({
      title: `${titlePrefix}-patch-empty`,
      startAt: '2026-09-15T09:00:00.000Z',
      endAt: '2026-09-15T10:00:00.000Z'
    })
    expect((await patchEvent(tokens.access, created.id, {})).statusCode).toEqual(400)
  })

  it('trims the title and drops the milliseconds of the dates (datetime(0) storage)', async () => {
    const content = await createTrackedEvent({
      title: `  ${titlePrefix}-trim  `,
      startAt: '2026-10-01T09:00:00.900Z',
      endAt: '2026-10-01T10:00:00.100Z'
    })
    expect(content.title).toBe(`${titlePrefix}-trim`)
    expect(content.startAt).toBe('2026-10-01T09:00:00.000Z')
    expect(content.endAt).toBe('2026-10-01T10:00:00.000Z')

    // Sub-second bounds that collapse to the same second must be a 400, never a DB CHECK failure (500).
    const collapsed = await createEvent({
      title: `${titlePrefix}-collapsed`,
      startAt: '2026-10-02T09:00:00.100Z',
      endAt: '2026-10-02T09:00:00.900Z'
    })
    expect(collapsed.statusCode).toEqual(400)
  })

  it('rejects an invalid event id with 400 and an unknown id with 404', async () => {
    expect((await getEvent(tokens.access, 'abc')).statusCode).toEqual(400)
    expect((await patchEvent(tokens.access, 'abc', { title: 'x' })).statusCode).toEqual(400)
    expect((await deleteEvent(tokens.access, 'abc')).statusCode).toEqual(400)

    const unknownId = 2_147_483_647
    expect((await getEvent(tokens.access, unknownId)).statusCode).toEqual(404)
    expect((await patchEvent(tokens.access, unknownId, { title: 'x' })).statusCode).toEqual(404)
    expect((await deleteEvent(tokens.access, unknownId)).statusCode).toEqual(404)
  })

  it('rejects an unauthenticated request', async () => {
    expect((await app.inject({ method: 'GET', url: CALENDARS_URL })).statusCode).toEqual(401)
  })

  it('returns 403 for a user without the personal_space permission', async () => {
    const noPersonalSpace = await createTestUser(USER_PERMISSION.WEBDAV)
    const { access } = await authManager.getTokens(noPersonalSpace)

    expect((await getCalendars(access)).statusCode).toEqual(403)
    expect((await getEvents(access, '2026-03-01T00:00:00.000Z', '2026-03-31T00:00:00.000Z')).statusCode).toEqual(403)
    expect((await getEvent(access, 1)).statusCode).toEqual(403)
    expect(
      (await createEvent({ title: `${titlePrefix}-forbidden`, startAt: '2026-03-10T09:00:00.000Z', endAt: '2026-03-10T10:00:00.000Z' }, access))
        .statusCode
    ).toEqual(403)
    expect((await patchEvent(access, 1, { title: 'x' })).statusCode).toEqual(403)
    expect((await deleteEvent(access, 1)).statusCode).toEqual(403)
  })

  it('deletes the personal events of a user when the user is deleted (cascade)', async () => {
    const owner = await createTestUser(USER_PERMISSION.PERSONAL_SPACE)
    const { access } = await authManager.getTokens(owner)
    const res = await createEvent({ title: `${titlePrefix}-cascade`, startAt: '2026-11-01T09:00:00.000Z', endAt: '2026-11-01T10:00:00.000Z' }, access)
    expect(res.statusCode).toEqual(201)
    const eventId = res.json().id as number
    expect(await calendarQueries.findPersonalById(owner.id, eventId)).toBeDefined()

    await deleteTestUser(owner)

    expect(await calendarQueries.findPersonalById(owner.id, eventId)).toBeUndefined()
    // The row must be gone for everyone, not only hidden from its former owner.
    expect((await getEvent(tokens.access, eventId)).statusCode).toEqual(404)
  })

  /* Helpers */

  function authHeader(token: string) {
    return { authorization: `Bearer ${token}` }
  }

  function getCalendars(token: string) {
    return app.inject({ method: 'GET', url: CALENDARS_URL, headers: authHeader(token) })
  }

  function getEvents(token: string, from: string, to: string) {
    return app.inject({ method: 'GET', url: EVENTS_URL, headers: authHeader(token), query: { from, to } })
  }

  async function createTestUser(permissions: string): Promise<UserModel> {
    const { applications: _applications, ...base } = generateUserTest(false)
    const user = await adminUsersManager.createUserOrGuest({ ...base, permissions } as CreateUserDto, USER_ROLE.USER)
    createdUsers.push(user)
    return user
  }

  async function deleteTestUser(user: UserModel) {
    await adminUsersManager.deleteUserOrGuest(user.id, user.login, { deleteSpace: true } satisfies DeleteUserDto)
    const index = createdUsers.indexOf(user)
    if (index !== -1) {
      createdUsers.splice(index, 1)
    }
  }

  function getEvent(token: string, id: number | string) {
    return app.inject({ method: 'GET', url: `${EVENTS_URL}/${id}`, headers: authHeader(token) })
  }

  function createEvent(body: Record<string, unknown>, token: string = tokens.access) {
    return app.inject({ method: 'POST', url: EVENTS_URL, headers: authHeader(token), body })
  }

  function patchEvent(token: string, id: number | string, body: Record<string, unknown>) {
    return app.inject({ method: 'PATCH', url: `${EVENTS_URL}/${id}`, headers: authHeader(token), body })
  }

  function deleteEvent(token: string, id: number | string) {
    return app.inject({ method: 'DELETE', url: `${EVENTS_URL}/${id}`, headers: authHeader(token) })
  }

  async function createTrackedEvent(body: Record<string, unknown>) {
    const res = await createEvent(body)
    expect(res.statusCode).toEqual(201)
    const content = res.json()
    createdEventIds.push(content.id)
    return content
  }

  function removeTrackedEvent(id: number) {
    const index = createdEventIds.indexOf(id)
    if (index !== -1) {
      createdEventIds.splice(index, 1)
    }
  }
})
