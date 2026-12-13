import { NestFastifyApplication } from '@nestjs/platform-fastify'
import { randomUUID } from 'node:crypto'
import { appBootstrap } from '../../app.bootstrap.js'
import { AuthManager } from '../../authentication/auth.service.js'
import { USER_PERMISSION } from '../users/constants/user.js'
import type { CreateUserDto } from '../users/dto/create-or-update-user.dto.js'
import type { DeleteUserDto } from '../users/dto/delete-user.dto.js'
import type { UserModel } from '../users/models/user.model.js'
import { AdminUsersManager } from '../users/services/admin-users-manager.service.js'
import { generateUserTest } from '../users/utils/test.js'
import { CALENDAR_ROLE } from './constants/calendar.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import { CalendarMembersQueries } from './services/calendar-members-queries.service.js'

const EVENTS_URL = `${CALENDAR_ROUTE.BASE}/${CALENDAR_ROUTE.EVENTS}`
// A race does not show on every run: each scenario is repeated on distinct days.
const ROUNDS = 8

interface TestUser {
  user: UserModel
  token: string
}

describe('Concurrent writes on block calendars (e2e)', () => {
  let app: NestFastifyApplication
  let authManager: AuthManager
  let adminUsersManager: AdminUsersManager
  let membersQueries: CalendarMembersQueries
  let first: TestUser
  let second: TestUser
  let blockId: number
  let otherBlockId: number
  let warnId: number

  const namePrefix = `calendar-race-e2e-${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const createdCalendarIds: number[] = []
  const createdUsers: UserModel[] = []

  beforeAll(async () => {
    app = await appBootstrap()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
    authManager = app.get(AuthManager)
    adminUsersManager = app.get(AdminUsersManager)
    membersQueries = app.get(CalendarMembersQueries)

    first = await createTestUser()
    second = await createTestUser()
    blockId = await createCalendar('block', 'block')
    otherBlockId = await createCalendar('other-block', 'block')
    warnId = await createCalendar('warn', 'warn')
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

  it('should only accept one of two simultaneous creations in a block calendar', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const body = { calendarId: blockId, title: 'race', ignoreConflicts: true, ...slot('2027-07', round, '09:00', '10:00') }
      await expectSingleWinner([create(first, body), create(second, body)], 201)
    }
  })

  it('should not accept a creation elsewhere while the block calendar takes the slot', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      // Both destinations have the two block calendars in their scope: locked in the same order, without deadlock.
      const times = slot('2027-08', round, '09:00', '10:00')
      await expectSingleWinner(
        [
          create(first, { calendarId: blockId, title: 'race', ...times }),
          create(second, { calendarId: otherBlockId, title: 'race', ignoreConflicts: true, ...times })
        ],
        201
      )
    }
  })

  it('should only accept one of two events moved to the same slot of a block calendar', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const events: number[] = []
      for (const [as, from, to] of [
        [first, '08:00', '09:00'],
        [second, '10:00', '11:00']
      ] as const) {
        const res = await create(as, { calendarId: blockId, title: 'race', ...slot('2027-09', round, from, to) })
        expect(res.statusCode).toEqual(201)
        events.push(res.json().id)
      }
      const target = { ...slot('2027-09', round, '14:00', '15:00'), ignoreConflicts: true }
      await expectSingleWinner([patch(first, events[0], target), patch(second, events[1], target)], 200)
    }
  })

  it('should keep a single winner with more simultaneous writers than database connections', async () => {
    const body = { calendarId: blockId, title: 'race', ...slot('2027-11', 0, '09:00', '10:00') }
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => create(i % 2 ? first : second, body)))
    expect(results.map((res) => res.statusCode).sort()).toEqual([201, ...Array<number>(24).fill(409)])
  })

  it('should accept both simultaneous creations in a warn calendar with ignoreConflicts', async () => {
    // Not a member of any block calendar: nothing is locked, and a warning stays overridable.
    const outsider = await createTestUser()
    await membersQueries.replaceMembers(
      warnId,
      [
        { userId: first.user.id, role: CALENDAR_ROLE.MANAGER },
        { userId: outsider.user.id, role: CALENDAR_ROLE.EDITOR }
      ],
      first.user.id
    )
    const body = { calendarId: warnId, title: 'race', ignoreConflicts: true, ...slot('2027-10', 0, '09:00', '10:00') }
    const results = await Promise.all([create(outsider, body), create(outsider, body)])
    expect(results.map((res) => res.statusCode)).toEqual([201, 201])
  })

  /* Helpers */

  async function expectSingleWinner(requests: ReturnType<typeof create>[], success: number) {
    const results = await Promise.all(requests)
    expect(results.map((res) => res.statusCode).sort()).toEqual([success, 409])
    expect(results.find((res) => res.statusCode === 409)!.json().code).toBe('CALENDAR_CONFLICT_BLOCKED')
  }

  async function createTestUser(): Promise<TestUser> {
    const { applications: _applications, ...base } = generateUserTest(false)
    const user = await adminUsersManager.createUserOrGuest({ ...base, permissions: USER_PERMISSION.CALENDAR } as CreateUserDto)
    createdUsers.push(user)
    return { user, token: (await authManager.getTokens(user)).access }
  }

  async function createCalendar(suffix: string, conflictPolicy: 'warn' | 'block'): Promise<number> {
    const result = await membersQueries.createCalendar({ name: `${namePrefix}-${suffix}`, conflictPolicy, createdByUserId: first.user.id }, [
      { userId: first.user.id, role: CALENDAR_ROLE.MANAGER },
      { userId: second.user.id, role: CALENDAR_ROLE.EDITOR }
    ])
    if (result.status !== 'created') {
      throw new Error(`Unable to create the calendar ${suffix}`)
    }
    createdCalendarIds.push(result.id)
    return result.id
  }

  function slot(month: string, round: number, from: string, to: string) {
    const day = `${month}-${String(round + 1).padStart(2, '0')}`
    return { startAt: `${day}T${from}:00.000Z`, endAt: `${day}T${to}:00.000Z` }
  }

  function create(as: TestUser, body: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: EVENTS_URL, headers: { authorization: `Bearer ${as.token}` }, body })
  }

  function patch(as: TestUser, id: number, body: Record<string, unknown>) {
    return app.inject({ method: 'PATCH', url: `${EVENTS_URL}/${id}`, headers: { authorization: `Bearer ${as.token}` }, body })
  }
})
