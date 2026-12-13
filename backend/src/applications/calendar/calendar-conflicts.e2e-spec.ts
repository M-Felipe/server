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
import { CalendarMembersQueries, type CreateCalendarValues } from './services/calendar-members-queries.service.js'

const CALENDARS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.CALENDARS}`
const SOURCES_URL = `${CALENDARS_URL}/${CALENDAR_ROUTE.COLLABORATIVE}`
const EVENTS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.EVENTS}`
const CONFLICTS_URL = `${EVENTS_URL}/${CALENDAR_ROUTE.CONFLICTS}`
const PREFERENCES_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.PREFERENCES}`
const DEFAULTS = { visibleInOverlay: true, colorOverride: null, includeInConflictCheck: true, notifyOnEvents: false }

interface TestUser {
  user: UserModel
  token: string
}

describe('Calendar conflicts, preferences and guests (e2e)', () => {
  let app: NestFastifyApplication
  let authManager: AuthManager
  let adminUsersManager: AdminUsersManager
  let membersQueries: CalendarMembersQueries
  let manager: TestUser
  let member: TestUser
  let guest: TestUser
  let freeBusy: TestUser
  let blockId: number
  let warnId: number
  let tokyoId: number
  let blockEventId: number
  let warnEventId: number

  const namePrefix = `calendar-conflicts-e2e-${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const createdCalendarIds: number[] = []
  const createdUsers: UserModel[] = []

  beforeAll(async () => {
    app = await appBootstrap()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
    authManager = app.get(AuthManager)
    adminUsersManager = app.get(AdminUsersManager)
    membersQueries = app.get(CalendarMembersQueries)

    manager = await createTestUser([USER_PERMISSION.CALENDAR, USER_PERMISSION.CALENDAR_ADMIN].join(USER_PERMS_SEP))
    member = await createTestUser(USER_PERMISSION.CALENDAR)
    // No stored permission: the calendar application of a guest is given by its role.
    guest = await createTestUser('', USER_ROLE.GUEST)
    freeBusy = await createTestUser(USER_PERMISSION.CALENDAR)

    // Written directly: the whitelists of the members are not the subject of these tests.
    blockId = await createCalendar('block', { conflictPolicy: 'block' }, [
      [member, CALENDAR_ROLE.EDITOR],
      [guest, CALENDAR_ROLE.VIEWER],
      [freeBusy, CALENDAR_ROLE.FREE_BUSY]
    ])
    warnId = await createCalendar('warn', { conflictPolicy: 'warn' }, [[member, CALENDAR_ROLE.EDITOR]])
    tokyoId = await createCalendar('tokyo', { timezone: 'Asia/Tokyo' }, [[member, CALENDAR_ROLE.EDITOR]])
  })

  afterAll(async () => {
    for (const id of createdCalendarIds) {
      await membersQueries.deleteNow(id)
    }
    for (const user of createdUsers) {
      await adminUsersManager.deleteUserOrGuest(user.id, user.login, { deleteSpace: true } satisfies DeleteUserDto)
    }
    await app.close()
  })

  it('should refuse an overlap with a block calendar, even with ignoreConflicts', async () => {
    const created = await create(member, { calendarId: blockId, title: 'blocking', ...slot('2027-05-10', '09:00', '10:00') })
    expect(created.statusCode).toEqual(201)
    blockEventId = created.json().id

    for (const calendarId of [blockId, warnId, undefined]) {
      for (const ignoreConflicts of [false, true]) {
        const res = await create(member, { calendarId, title: 'x', ignoreConflicts, ...slot('2027-05-10', '09:30', '10:30') })
        expect(res.statusCode).toEqual(409)
        expect(res.json()).toMatchObject({ code: 'CALENDAR_CONFLICT_BLOCKED', conflicts: [{ id: blockEventId, calendarId: blockId }] })
      }
    }

    const check = await conflicts(member, slot('2027-05-10', '09:30', '10:30'))
    expect(check.statusCode).toEqual(200)
    expect(check.json()).toMatchObject({ blocking: true, conflicts: [{ id: blockEventId, title: 'blocking', masked: false }] })
    // The event does not conflict with itself.
    expect((await patch(member, blockEventId, { endAt: '2027-05-10T10:15:00.000Z' })).statusCode).toEqual(200)
  })

  it('should warn about an overlap with a warn calendar, and accept it with ignoreConflicts', async () => {
    const created = await create(member, { calendarId: warnId, title: 'warning', ...slot('2027-05-11', '09:00', '10:00') })
    expect(created.statusCode).toEqual(201)
    warnEventId = created.json().id

    const body = { title: 'x', ...slot('2027-05-11', '09:30', '10:30') }
    const res = await create(member, body)
    expect(res.statusCode).toEqual(409)
    expect(res.json()).toMatchObject({ code: 'CALENDAR_CONFLICT_WARNING', conflicts: [{ id: warnEventId, calendarId: warnId }] })

    const accepted = await create(member, { ...body, ignoreConflicts: true })
    expect(accepted.statusCode).toEqual(201)

    // Both calendars conflict: the block one prevails and is reported first.
    const both = await conflicts(member, { startAt: '2027-05-10T09:00:00.000Z', endAt: '2027-05-11T12:00:00.000Z' })
    expect(both.json().blocking).toBe(true)
    expect(both.json().conflicts.map((c: { id: number }) => c.id)).toEqual([blockEventId, warnEventId, accepted.json().id])
    expect((await remove(member, accepted.json().id)).statusCode).toEqual(204)
  })

  it('should give the default preferences, then store the changes', async () => {
    const before = await preferences(member)
    expect(before.statusCode).toEqual(200)
    expect(before.json()).toEqual([
      { sourceKey: 'personal', calendarId: null, ...DEFAULTS },
      { sourceKey: `cal:${blockId}`, calendarId: blockId, ...DEFAULTS },
      { sourceKey: `cal:${tokyoId}`, calendarId: tokyoId, ...DEFAULTS },
      { sourceKey: `cal:${warnId}`, calendarId: warnId, ...DEFAULTS }
    ])

    const updated = await putPreference(member, { sourceKey: `cal:${warnId}`, includeInConflictCheck: false, colorOverride: '#123456' })
    expect(updated.statusCode).toEqual(200)
    const expected = { ...DEFAULTS, includeInConflictCheck: false, colorOverride: '#123456' }
    expect(updated.json()).toEqual({ sourceKey: `cal:${warnId}`, calendarId: warnId, ...expected })

    // A second write keeps the values it does not provide.
    const again = await putPreference(member, { sourceKey: `cal:${warnId}`, visibleInOverlay: false })
    expect(again.json()).toMatchObject({ ...expected, visibleInOverlay: false })

    const sources = await app.inject({ method: 'GET', url: SOURCES_URL, headers: headers(member) })
    expect(sources.json().find((s: { calendarId: number }) => s.calendarId === warnId)).toMatchObject({ ...expected, visibleInOverlay: false })

    expect((await putPreference(member, { sourceKey: 'personal', notifyOnEvents: true })).statusCode).toEqual(200)
    const personal = await app.inject({ method: 'GET', url: CALENDARS_URL, headers: headers(member) })
    expect(personal.json()).toMatchObject([{ id: 'personal', ...DEFAULTS, notifyOnEvents: true }])

    expect((await putPreference(member, { sourceKey: 'personal' })).statusCode).toEqual(400)
    expect((await putPreference(member, { sourceKey: 'personal', colorOverride: 'red' })).statusCode).toEqual(400)
    expect((await putPreference(member, { sourceKey: 'cal:2147483647', visibleInOverlay: false })).statusCode).toEqual(404)
    // not a member of this calendar
    expect((await putPreference(freeBusy, { sourceKey: `cal:${warnId}`, visibleInOverlay: false })).statusCode).toEqual(404)
  })

  it('should leave an excluded calendar out of the check, unless it is the destination', async () => {
    const overlapping = slot('2027-05-11', '09:30', '10:30')
    expect((await conflicts(member, overlapping)).json()).toEqual({ blocking: false, conflicts: [] })
    expect((await conflicts(member, { ...overlapping, calendarId: warnId })).json()).toMatchObject({ conflicts: [{ id: warnEventId }] })
  })

  it('should only give the slot of a free/busy conflict', async () => {
    const res = await conflicts(freeBusy, slot('2027-05-10', '09:30', '10:30'))
    expect(res.json().blocking).toBe(true)
    expect(res.json().conflicts).toEqual([
      {
        id: blockEventId,
        calendarId: blockId,
        calendarName: `${namePrefix}-block`,
        calendarColor: '#1c68b0',
        startAt: '2027-05-10T09:00:00.000Z',
        endAt: '2027-05-10T10:15:00.000Z',
        allDay: false,
        busyStatus: 'busy',
        masked: true
      }
    ])
    const written = await create(freeBusy, { title: 'x', ...slot('2027-05-10', '09:30', '10:30') })
    expect(written.statusCode).toEqual(409)
    expect(written.body).not.toContain('blocking"')
  })

  it('should compare an all-day event over its day in the effective timezone', async () => {
    const day = { allDay: true, busyStatus: 'busy', startAt: '2027-06-10T00:00:00.000Z', endAt: '2027-06-10T00:00:00.000Z' }
    const created = await create(member, { title: 'all-day', ...day, timezone: 'America/Sao_Paulo' })
    expect(created.statusCode).toEqual(201)
    const ids = async (body: Record<string, unknown>) => (await conflicts(member, body)).json().conflicts.map((c: { id: number }) => c.id)

    // Sao Paulo (UTC-3): 21:00 on the 9th is not the 10th, 21:00 on the 10th is.
    const zone = { timezone: 'America/Sao_Paulo' }
    expect(await ids({ ...slot('2027-06-10', '00:00', '01:00'), ...zone })).toEqual([])
    expect(await ids({ ...slot('2027-06-11', '00:00', '01:00'), ...zone })).toEqual([created.json().id])
    // Without a timezone, the day is the UTC one.
    expect(await ids(slot('2027-06-10', '00:00', '01:00'))).toEqual([created.json().id])

    // The all-day events of a collaborative calendar follow its timezone, here Tokyo (UTC+9).
    const tokyo = await create(member, {
      calendarId: tokyoId,
      title: 'tokyo',
      ...day,
      startAt: '2027-06-20T00:00:00.000Z',
      endAt: '2027-06-20T00:00:00.000Z'
    })
    expect(tokyo.statusCode).toEqual(201)
    expect(await ids({ ...slot('2027-06-19', '15:00', '16:00'), ...zone })).toEqual([tokyo.json().id])
    expect(await ids({ ...slot('2027-06-20', '15:00', '16:00'), ...zone })).toEqual([])
    // And the other way round: an all-day candidate against a timed event of the personal calendar.
    const timed = await create(member, { title: 'timed', ...slot('2027-06-24', '16:00', '17:00') })
    expect(timed.statusCode).toEqual(201)
    const candidate = { calendarId: tokyoId, ...day, startAt: '2027-06-25T00:00:00.000Z', endAt: '2027-06-25T00:00:00.000Z' }
    expect(await ids(candidate)).toEqual([timed.json().id])
  })

  it('should give a guest member the calendar, without any personal one', async () => {
    const sources = await app.inject({ method: 'GET', url: SOURCES_URL, headers: headers(guest) })
    expect(sources.statusCode).toEqual(200)
    expect(sources.json()).toMatchObject([{ calendarId: blockId, role: CALENDAR_ROLE.VIEWER, canCreate: false }])

    const window = { from: '2027-05-01T00:00:00.000Z', to: '2027-06-01T00:00:00.000Z' }
    const events = await app.inject({ method: 'GET', url: EVENTS_URL, headers: headers(guest), query: { ...window, calendarIds: `${blockId}` } })
    expect(events.statusCode).toEqual(200)
    expect(events.json().map((e: { id: number }) => e.id)).toEqual([blockEventId])

    const personal = await app.inject({ method: 'GET', url: CALENDARS_URL, headers: headers(guest) })
    expect(personal.json()).toEqual([])
    expect((await app.inject({ method: 'GET', url: EVENTS_URL, headers: headers(guest), query: window })).statusCode).toEqual(403)
    expect((await preferences(guest)).json()).toEqual([{ sourceKey: `cal:${blockId}`, calendarId: blockId, ...DEFAULTS }])
    expect((await putPreference(guest, { sourceKey: `cal:${blockId}`, visibleInOverlay: false })).statusCode).toEqual(200)
    expect((await putPreference(guest, { sourceKey: 'personal', visibleInOverlay: false })).statusCode).toEqual(403)

    const body = { title: 'x', ...slot('2027-05-20', '09:00', '10:00') }
    expect((await create(guest, body)).statusCode).toEqual(403)
    expect((await create(guest, { ...body, calendarId: blockId })).statusCode).toEqual(403)
    const calendar = { name: namePrefix, members: [{ userId: member.user.id, role: CALENDAR_ROLE.MANAGER }] }
    expect((await app.inject({ method: 'POST', url: CALENDARS_URL, headers: headers(guest), body: calendar })).statusCode).toEqual(403)
  })

  it('should ignore a disabled block calendar, whose preferences cannot be changed', async () => {
    await membersQueries.disableCalendar(blockId, manager.user.id)
    expect((await conflicts(member, slot('2027-05-10', '09:30', '10:30'))).json()).toEqual({ blocking: false, conflicts: [] })
    expect((await putPreference(member, { sourceKey: `cal:${blockId}`, visibleInOverlay: false })).statusCode).toEqual(404)
    expect((await preferences(member)).json().map((p: { calendarId: number | null }) => p.calendarId)).not.toContain(blockId)
  })

  /* Helpers */

  async function createTestUser(permissions: string, role: USER_ROLE = USER_ROLE.USER): Promise<TestUser> {
    const { applications: _applications, ...base } = generateUserTest(false)
    const user = await adminUsersManager.createUserOrGuest({ ...base, permissions } as CreateUserDto, role)
    createdUsers.push(user)
    return { user, token: (await authManager.getTokens(user)).access }
  }

  async function createCalendar(suffix: string, values: Partial<CreateCalendarValues>, members: [TestUser, number][]): Promise<number> {
    const result = await membersQueries.createCalendar({ name: `${namePrefix}-${suffix}`, createdByUserId: manager.user.id, ...values }, [
      { userId: manager.user.id, role: CALENDAR_ROLE.MANAGER },
      ...members.map(([{ user }, role]) => ({ userId: user.id, role: role as typeof CALENDAR_ROLE.VIEWER }))
    ])
    if (result.status !== 'created') {
      throw new Error(`Unable to create the calendar ${suffix}`)
    }
    createdCalendarIds.push(result.id)
    return result.id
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

  function conflicts(as: TestUser, body: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: CONFLICTS_URL, headers: headers(as), body })
  }

  function patch(as: TestUser, id: number, body: Record<string, unknown>) {
    return app.inject({ method: 'PATCH', url: `${EVENTS_URL}/${id}`, headers: headers(as), body })
  }

  function remove(as: TestUser, id: number) {
    return app.inject({ method: 'DELETE', url: `${EVENTS_URL}/${id}`, headers: headers(as) })
  }

  function preferences(as: TestUser) {
    return app.inject({ method: 'GET', url: PREFERENCES_URL, headers: headers(as) })
  }

  function putPreference(as: TestUser, body: Record<string, unknown>) {
    return app.inject({ method: 'PUT', url: PREFERENCES_URL, headers: headers(as), body })
  }
})
