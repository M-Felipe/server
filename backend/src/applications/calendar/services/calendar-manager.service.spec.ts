import { ConflictException, HttpException, HttpStatus } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import type { Mocked } from 'vitest'
import { USER_PERMISSION } from '../../users/constants/user.js'
import type { UserModel } from '../../users/models/user.model.js'
import { CALENDAR_ROLE, CALENDAR_SCOPE, type CalendarRole, PERSONAL_CALENDAR } from '../constants/calendar.js'
import { CalendarManager } from './calendar-manager.service.js'
import { CalendarMembersQueries } from './calendar-members-queries.service.js'
import { CalendarNotifications } from './calendar-notifications.service.js'
import { CalendarQueries, type CalendarConflictRow, type CalendarEventRow } from './calendar-queries.service.js'

describe(CalendarManager.name, () => {
  let manager: CalendarManager
  let queries: Mocked<CalendarQueries>
  let membersQueries: Mocked<CalendarMembersQueries>
  let notifications: Mocked<CalendarNotifications>

  const user = { id: 7, isAdmin: false } as unknown as UserModel
  const admin = { id: 1, isAdmin: true } as unknown as UserModel

  const createdAt = new Date('2026-01-01T00:00:00Z')

  const makeEvent = (overrides: Partial<CalendarEventRow> = {}): CalendarEventRow => ({
    id: 10,
    ownerId: user.id,
    calendarId: null,
    createdByUserId: user.id,
    updatedByUserId: user.id,
    title: 'Meeting',
    description: 'desc',
    startAt: new Date('2026-03-10T09:00:00Z'),
    endAt: new Date('2026-03-10T10:00:00Z'),
    allDay: false,
    busyStatus: 'busy',
    location: 'Room 1',
    meetingUrl: 'https://example.com/room',
    createdAt,
    modifiedAt: createdAt,
    creatorLogin: 'john',
    creatorFirstName: 'John',
    creatorLastName: 'Doe',
    ...overrides
  })

  const expectHttpError = async (promise: Promise<unknown>, status: HttpStatus) => {
    const error = await promise.then(
      () => undefined,
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(HttpException)
    expect((error as HttpException).getStatus()).toBe(status)
  }

  /* Stands for the transaction holding the locked calendars. */
  const TX = { name: 'tx' } as any

  /* The stored busy events: as the real query, only those of the searched calendars are returned. */
  const givenConflicts = (...rows: CalendarConflictRow[]) => {
    queries.findConflicts.mockImplementation(async (targets) =>
      rows.filter((row) => targets.some((t) => ('ownerId' in t ? row.calendarId === null : t.calendarId === row.calendarId)))
    )
  }

  const row = (id: number, calendarId: number | null = null): CalendarConflictRow => ({
    id,
    calendarId,
    title: `Existing ${id}`,
    startAt: new Date('2026-03-10T09:00:00Z'),
    endAt: new Date('2026-03-10T10:00:00Z'),
    allDay: false,
    busyStatus: 'busy'
  })

  /* How a row of the personal calendar is reported. */
  const personalConflict = (id: number) => ({ ...row(id), calendarName: 'Personal', calendarColor: '#1c68b0', masked: false })

  /* The targets of every searched calendar, blocking and warning groups together. */
  const searched = () => queries.findConflicts.mock.calls.flatMap(([targets]) => targets)

  const window = (from: Date, to: Date) => ({ from, to, dayFrom: from, dayTo: to })

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CalendarManager,
        {
          provide: CalendarQueries,
          useValue: {
            findById: vi.fn(),
            listInRange: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
            findConflicts: vi.fn(),
            withLockedCalendars: vi.fn()
          }
        },
        {
          provide: CalendarMembersQueries,
          useValue: {
            findCalendarById: vi.fn(),
            findMemberRole: vi.fn(),
            findCollaborativeSourcesForUser: vi.fn(),
            findPreferences: vi.fn(),
            upsertPreference: vi.fn()
          }
        },
        { provide: CalendarNotifications, useValue: { eventChanged: vi.fn() } }
      ]
    }).compile()
    manager = module.get(CalendarManager)
    queries = module.get(CalendarQueries)
    membersQueries = module.get(CalendarMembersQueries)
    notifications = module.get(CalendarNotifications)
  })

  beforeEach(() => {
    vi.resetAllMocks()
    // default: the created/updated row echoes the persisted values
    queries.create.mockImplementation(async (values: any) => makeEvent({ ...values }))
    givenConflicts()
    queries.withLockedCalendars.mockImplementation((_calendarIds, work) => work(TX))
    membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([])
    membersQueries.findPreferences.mockResolvedValue([])
  })

  it('should be defined', () => {
    expect(manager).toBeDefined()
  })

  describe('notifications', () => {
    const existing = makeEvent()
    const slot = { startAt: existing.startAt, endAt: existing.endAt, allDay: false }

    beforeEach(() => {
      queries.findById.mockResolvedValue(existing)
      queries.update.mockImplementation(async (_id, _scope, values: any) => makeEvent(values))
      queries.delete.mockResolvedValue(true)
    })

    it('should pass the creation and the deletion on with notifyMembers', async () => {
      await manager.create(user, { title: 'x', ...slot, notifyMembers: true })
      expect(notifications.eventChanged).toHaveBeenLastCalledWith(user, 'calendar_event_created', expect.anything(), expect.anything(), true)
      expect(queries.create.mock.calls[0][0]).not.toHaveProperty('notifyMembers')

      await manager.delete(user, 10, false)
      expect(notifications.eventChanged).toHaveBeenLastCalledWith(user, 'calendar_event_deleted', expect.anything(), existing, false)
    })

    it.each([
      ['title', { title: 'Renamed' }],
      ['start', { startAt: new Date('2026-03-10T08:00:00Z') }],
      ['end', { endAt: new Date('2026-03-10T11:00:00Z') }],
      ['all-day flag', { allDay: true }],
      ['location', { location: 'Room 2' }],
      ['meeting URL', { meetingUrl: null }]
    ])('should notify a change of the %s', async (_field, dto) => {
      await manager.update(user, 10, dto)
      expect(notifications.eventChanged).toHaveBeenCalledWith(user, 'calendar_event_updated', expect.anything(), expect.anything(), undefined)
    })

    it.each([
      ['description', { description: 'other' }],
      ['busy status', { busyStatus: 'free' as const }],
      ['same values', { title: existing.title, location: existing.location, startAt: existing.startAt }]
    ])('should only notify a change of the %s on request', async (_field, dto) => {
      await manager.update(user, 10, dto)
      expect(notifications.eventChanged).not.toHaveBeenCalled()
      await manager.update(user, 10, { ...dto, notifyMembers: true })
      expect(notifications.eventChanged).toHaveBeenCalledWith(user, 'calendar_event_updated', expect.anything(), expect.anything(), true)
    })

    it('should notify nothing when the write fails', async () => {
      queries.delete.mockResolvedValue(false)
      await expectHttpError(manager.delete(user, 10, true), HttpStatus.NOT_FOUND)
      expect(notifications.eventChanged).not.toHaveBeenCalled()
    })
  })

  describe('calendars', () => {
    const defaults = { visibleInOverlay: true, colorOverride: null, includeInConflictCheck: true, notifyOnEvents: false }

    it('should return only the personal calendar, with the default preferences', async () => {
      await expect(manager.calendars(user)).resolves.toEqual([{ ...PERSONAL_CALENDAR, ...defaults }])
      await expect(manager.calendars(admin)).resolves.toEqual([{ ...PERSONAL_CALENDAR, ...defaults }])
    })

    it('should return the stored preferences of the personal calendar', async () => {
      membersQueries.findPreferences.mockResolvedValue([
        { sourceKey: 'personal', visibleInOverlay: false, colorOverride: '#000000', includeInConflictCheck: false, notifyOnEvents: true } as any
      ])
      await expect(manager.calendars(user)).resolves.toEqual([
        { ...PERSONAL_CALENDAR, visibleInOverlay: false, colorOverride: '#000000', includeInConflictCheck: false, notifyOnEvents: true }
      ])
    })

    it.each([
      ['guest', { id: 7, isGuest: true }],
      ['link', { id: 7, isLink: true }]
    ])('should give no personal calendar to a %s', async (_kind, restricted) => {
      await expect(manager.calendars(restricted as unknown as UserModel)).resolves.toEqual([])
    })
  })

  describe('list', () => {
    it('should delegate the window to the queries for the current user and map the results', async () => {
      const from = new Date('2026-03-01T00:00:00Z')
      const to = new Date('2026-04-01T00:00:00Z')
      queries.listInRange.mockResolvedValue([makeEvent({ id: 1 }), makeEvent({ id: 2, title: 'Other' })])

      const res = await manager.list(user, from, to)

      expect(queries.listInRange).toHaveBeenCalledTimes(1)
      expect(queries.listInRange).toHaveBeenCalledWith(user.id, [], from, to)
      expect(res.map((e) => e.id)).toEqual([1, 2])
      expect(res[0]).toMatchObject({ scope: CALENDAR_SCOPE.PERSONAL, canEdit: true, canDelete: true })
    })

    it('should return an empty list when there is no event', async () => {
      queries.listInRange.mockResolvedValue([])
      await expect(manager.list(user, new Date(), new Date())).resolves.toEqual([])
    })

    it('should expose only the public props (no owner or audit fields)', async () => {
      queries.listInRange.mockResolvedValue([makeEvent()])
      const [res] = await manager.list(user, new Date(), new Date())
      expect(Object.keys(res).sort()).toEqual(
        [
          'id',
          'calendarId',
          'calendarName',
          'calendarColor',
          'role',
          'masked',
          'createdBy',
          'title',
          'description',
          'startAt',
          'endAt',
          'allDay',
          'busyStatus',
          'location',
          'meetingUrl',
          'createdAt',
          'modifiedAt',
          'scope',
          'canEdit',
          'canDelete'
        ].sort()
      )
    })
  })

  describe('get', () => {
    it('should look up the event by (user.id, id) and return its props', async () => {
      queries.findById.mockResolvedValue(makeEvent())
      const res = await manager.get(user, 10)
      expect(queries.findById).toHaveBeenCalledWith(10)
      expect(res).toMatchObject({ id: 10, title: 'Meeting', scope: CALENDAR_SCOPE.PERSONAL })
    })

    it('should throw 404 when the event does not belong to the user', async () => {
      queries.findById.mockResolvedValue(undefined)
      await expectHttpError(manager.get(user, 99), HttpStatus.NOT_FOUND)
    })

    it('should throw 404 for a personal event of another user, even for an administrator', async () => {
      queries.findById.mockResolvedValue(makeEvent())
      await expectHttpError(manager.get(admin, 10), HttpStatus.NOT_FOUND)
    })
  })

  describe('create', () => {
    const base = {
      title: 'Meeting',
      description: 'desc',
      location: 'Room 1',
      meetingUrl: 'https://example.com/room',
      startAt: new Date('2026-03-10T09:00:00Z'),
      endAt: new Date('2026-03-10T10:00:00Z'),
      allDay: false
    }

    it('should set owner and audit fields to the user and keep calendarId null', async () => {
      await manager.create(user, base)
      expect(queries.create).toHaveBeenCalledTimes(1)
      expect(queries.create).toHaveBeenCalledWith(
        {
          ownerId: user.id,
          calendarId: null,
          createdByUserId: user.id,
          updatedByUserId: user.id,
          title: 'Meeting',
          description: 'desc',
          location: 'Room 1',
          meetingUrl: 'https://example.com/room',
          startAt: base.startAt,
          endAt: base.endAt,
          allDay: false,
          busyStatus: 'busy'
        },
        undefined
      )
    })

    it('should default missing optional fields to null', async () => {
      await manager.create(user, { title: 'T', startAt: base.startAt, endAt: base.endAt, allDay: false })
      expect(queries.create).toHaveBeenCalledWith(expect.objectContaining({ description: null, location: null, meetingUrl: null }), undefined)
    })

    it('should use the user id (not an admin flag) as owner when an admin creates', async () => {
      await manager.create(admin, base)
      expect(queries.create).toHaveBeenCalledWith(expect.objectContaining({ ownerId: admin.id, calendarId: null }), undefined)
    })

    it('should not alter the dates of a timed event', async () => {
      await manager.create(user, { ...base, startAt: new Date('2026-03-10T09:30:00Z'), endAt: new Date('2026-03-12T17:45:00Z') })
      const values = queries.create.mock.calls[0][0]
      expect(values.startAt).toEqual(new Date('2026-03-10T09:30:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-12T17:45:00Z'))
    })

    it('should normalize a one-day all-day event to [00:00Z, next day 00:00Z)', async () => {
      await manager.create(user, { ...base, allDay: true, startAt: new Date('2026-03-10T09:00:00Z'), endAt: new Date('2026-03-10T10:00:00Z') })
      const values = queries.create.mock.calls[0][0]
      expect(values.allDay).toBe(true)
      expect(values.startAt).toEqual(new Date('2026-03-10T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-11T00:00:00Z'))
    })

    it('should normalize a multi-day all-day event with an inclusive end date', async () => {
      await manager.create(user, { ...base, allDay: true, startAt: new Date('2026-03-10T15:00:00Z'), endAt: new Date('2026-03-12T01:00:00Z') })
      const values = queries.create.mock.calls[0][0]
      expect(values.startAt).toEqual(new Date('2026-03-10T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-13T00:00:00Z'))
    })

    it('should floor in UTC, not in local time, for dates with an offset', async () => {
      // 2026-03-10T22:00-03:00 === 2026-03-11T01:00Z → UTC day is the 11th
      await manager.create(user, {
        ...base,
        allDay: true,
        startAt: new Date('2026-03-10T22:00:00-03:00'),
        endAt: new Date('2026-03-10T23:00:00-03:00')
      })
      const values = queries.create.mock.calls[0][0]
      expect(values.startAt).toEqual(new Date('2026-03-11T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-12T00:00:00Z'))
    })

    it('should accept an all-day event with the same start and end date (stored as [day 00:00Z, next day 00:00Z))', async () => {
      await manager.create(user, {
        ...base,
        allDay: true,
        startAt: new Date('2026-03-10T00:00:00Z'),
        endAt: new Date('2026-03-10T00:00:00Z')
      })
      const values = queries.create.mock.calls[0][0]
      expect(values.startAt).toEqual(new Date('2026-03-10T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-11T00:00:00Z'))
    })

    it('should reject with 400 an all-day event whose end day is before the start day', async () => {
      await expectHttpError(
        manager.create(user, { ...base, allDay: true, startAt: new Date('2026-03-11T00:00:00Z'), endAt: new Date('2026-03-10T00:00:00Z') }),
        HttpStatus.BAD_REQUEST
      )
      expect(queries.create).not.toHaveBeenCalled()
    })

    describe('all-day date contract', () => {
      // The client sends the calendar date as `YYYY-MM-DDT00:00:00.000Z`; the server only keeps the UTC day.
      it('should keep the exact calendar day when the client sends UTC midnight', async () => {
        await manager.create(user, {
          ...base,
          allDay: true,
          startAt: new Date('2026-03-10T00:00:00.000Z'),
          endAt: new Date('2026-03-12T00:00:00.000Z')
        })
        const values = queries.create.mock.calls[0][0]
        expect(values.startAt).toEqual(new Date('2026-03-10T00:00:00Z'))
        expect(values.endAt).toEqual(new Date('2026-03-13T00:00:00Z'))
      })

      it('should normalize an offset input by its UTC instant (the client must not use offsets for all-day events)', async () => {
        // 2026-03-10T01:00+02:00 === 2026-03-09T23:00Z → the UTC day is the 9th, not the 10th
        await manager.create(user, {
          ...base,
          allDay: true,
          startAt: new Date('2026-03-10T01:00:00+02:00'),
          endAt: new Date('2026-03-10T01:00:00+02:00')
        })
        const values = queries.create.mock.calls[0][0]
        expect(values.startAt).toEqual(new Date('2026-03-09T00:00:00Z'))
        expect(values.endAt).toEqual(new Date('2026-03-10T00:00:00Z'))
      })
    })

    it('should return the props of the created event', async () => {
      const res = await manager.create(user, base)
      expect(res).toMatchObject({ id: 10, title: 'Meeting', scope: CALENDAR_SCOPE.PERSONAL, canEdit: true, canDelete: true })
    })

    it('should reject with 400 and not persist when endAt is not after startAt', async () => {
      await expectHttpError(manager.create(user, { ...base, endAt: base.startAt }), HttpStatus.BAD_REQUEST)
      expect(queries.create).not.toHaveBeenCalled()
    })
  })

  describe('update', () => {
    const timed = () => makeEvent()
    const allDayEvent = () =>
      makeEvent({
        allDay: true,
        startAt: new Date('2026-03-10T00:00:00Z'),
        endAt: new Date('2026-03-11T00:00:00Z')
      })

    beforeEach(() => {
      queries.update.mockImplementation(async (id: number, _scope: unknown, values: any) => makeEvent({ id, ...values }))
    })

    it('should update only the title and preserve every other field', async () => {
      queries.findById.mockResolvedValue(timed())

      await manager.update(user, 10, { title: 'Renamed' })

      expect(queries.findById).toHaveBeenCalledWith(10)
      expect(queries.update).toHaveBeenCalledTimes(1)
      const [id, scope, values] = queries.update.mock.calls[0]
      expect(id).toBe(10)
      expect(scope).toEqual({ ownerId: user.id })
      expect(values).toEqual({
        title: 'Renamed',
        updatedByUserId: user.id,
        modifiedAt: expect.any(Date)
      })
      expect(values).not.toHaveProperty('description')
      expect(values).not.toHaveProperty('location')
      expect(values).not.toHaveProperty('meetingUrl')
    })

    it('should allow clearing nullable fields with null', async () => {
      queries.findById.mockResolvedValue(timed())
      await manager.update(user, 10, { description: null, location: null, meetingUrl: null })
      const values = queries.update.mock.calls[0][2]
      expect(values).toMatchObject({ description: null, location: null, meetingUrl: null })
    })

    it('should set updatedByUserId to the user and never move the event to another calendar', async () => {
      queries.findById.mockResolvedValue(makeEvent({ updatedByUserId: 99, createdByUserId: 99 }))
      await manager.update(user, 10, { title: 'x' })
      const values = queries.update.mock.calls[0][2]
      expect(values.updatedByUserId).toBe(user.id)
      expect(values).not.toHaveProperty('ownerId')
      expect(values).not.toHaveProperty('calendarId')
      expect(values).not.toHaveProperty('createdByUserId')
      expect(queries.update.mock.calls[0][1]).toEqual({ ownerId: user.id })
    })

    it('should update a single date and keep the other one', async () => {
      const existing = timed()
      queries.findById.mockResolvedValue(existing)

      await manager.update(user, 10, { endAt: new Date('2026-03-10T12:00:00Z') })
      let values = queries.update.mock.calls[0][2]
      expect(values.startAt).toEqual(existing.startAt)
      expect(values.endAt).toEqual(new Date('2026-03-10T12:00:00Z'))

      await manager.update(user, 10, { startAt: new Date('2026-03-10T08:00:00Z') })
      values = queries.update.mock.calls[1][2]
      expect(values.startAt).toEqual(new Date('2026-03-10T08:00:00Z'))
      expect(values.endAt).toEqual(existing.endAt)
    })

    it('should reject with 400 when a new endAt is not after the stored startAt', async () => {
      queries.findById.mockResolvedValue(timed())
      await expectHttpError(manager.update(user, 10, { endAt: new Date('2026-03-10T09:00:00Z') }), HttpStatus.BAD_REQUEST)
      await expectHttpError(manager.update(user, 10, { endAt: new Date('2026-03-10T08:00:00Z') }), HttpStatus.BAD_REQUEST)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should reject with 400 when a new startAt is not before the stored endAt', async () => {
      queries.findById.mockResolvedValue(timed())
      await expectHttpError(manager.update(user, 10, { startAt: new Date('2026-03-10T10:00:00Z') }), HttpStatus.BAD_REQUEST)
      await expectHttpError(manager.update(user, 10, { startAt: new Date('2026-03-10T11:00:00Z') }), HttpStatus.BAD_REQUEST)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should reject with 400 when both dates are provided and endAt <= startAt', async () => {
      queries.findById.mockResolvedValue(timed())
      await expectHttpError(
        manager.update(user, 10, { startAt: new Date('2026-03-10T10:00:00Z'), endAt: new Date('2026-03-10T10:00:00Z') }),
        HttpStatus.BAD_REQUEST
      )
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should convert a timed event to all-day, normalizing the stored bounds', async () => {
      queries.findById.mockResolvedValue(makeEvent({ startAt: new Date('2026-03-10T09:00:00Z'), endAt: new Date('2026-03-12T10:00:00Z') }))
      await manager.update(user, 10, { allDay: true })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(true)
      expect(values.startAt).toEqual(new Date('2026-03-10T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-13T00:00:00Z'))
    })

    it('should convert a same-day timed event to a one-day all-day event', async () => {
      queries.findById.mockResolvedValue(timed())
      await manager.update(user, 10, { allDay: true })
      const values = queries.update.mock.calls[0][2]
      expect(values.startAt).toEqual(new Date('2026-03-10T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-11T00:00:00Z'))
    })

    it('should normalize provided dates when the event is (or becomes) all-day', async () => {
      queries.findById.mockResolvedValue(timed())
      await manager.update(user, 10, { allDay: true, startAt: new Date('2026-03-20T15:00:00Z'), endAt: new Date('2026-03-22T01:00:00Z') })
      const values = queries.update.mock.calls[0][2]
      expect(values.startAt).toEqual(new Date('2026-03-20T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-23T00:00:00Z'))
    })

    it('should normalize new dates on an already all-day event without changing allDay', async () => {
      queries.findById.mockResolvedValue(allDayEvent())
      await manager.update(user, 10, { startAt: new Date('2026-03-12T18:00:00Z'), endAt: new Date('2026-03-14T02:00:00Z') })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(true)
      expect(values.startAt).toEqual(new Date('2026-03-12T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-15T00:00:00Z'))
    })

    it.each([
      ['only the title changes', { title: 'Holiday' }],
      ['allDay is re-sent as true', { allDay: true }]
    ])('should not write back the slot of an all-day event when %s', async (_name, dto) => {
      queries.findById.mockResolvedValue(allDayEvent())
      await manager.update(user, 10, dto)
      const values = queries.update.mock.calls[0][2]
      for (const field of ['startAt', 'endAt', 'allDay', 'busyStatus']) {
        expect(values).not.toHaveProperty(field)
      }
    })

    it('should keep the other stored bound unchanged when updating one date of an all-day event', async () => {
      const existing = makeEvent({
        allDay: true,
        startAt: new Date('2026-03-10T00:00:00Z'),
        endAt: new Date('2026-03-13T00:00:00Z')
      })
      queries.findById.mockResolvedValue(existing)
      await manager.update(user, 10, { endAt: new Date('2026-03-15T08:00:00Z') })
      const values = queries.update.mock.calls[0][2]
      expect(values.startAt).toEqual(existing.startAt)
      expect(values.endAt).toEqual(new Date('2026-03-16T00:00:00Z'))
    })

    it('should reject with 400 when normalization leaves endAt <= startAt (new start after stored all-day end)', async () => {
      queries.findById.mockResolvedValue(allDayEvent())
      await expectHttpError(manager.update(user, 10, { startAt: new Date('2026-03-11T05:00:00Z') }), HttpStatus.BAD_REQUEST)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should reject with 400 when an all-day endAt falls before the start day', async () => {
      queries.findById.mockResolvedValue(allDayEvent())
      // end day 2026-03-09 → normalized end 2026-03-10T00:00Z, equal to the stored start
      await expectHttpError(manager.update(user, 10, { endAt: new Date('2026-03-09T12:00:00Z') }), HttpStatus.BAD_REQUEST)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should accept an all-day update where both dates are the same day', async () => {
      queries.findById.mockResolvedValue(allDayEvent())
      await manager.update(user, 10, { startAt: new Date('2026-03-20T00:00:00Z'), endAt: new Date('2026-03-20T00:00:00Z') })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(true)
      expect(values.startAt).toEqual(new Date('2026-03-20T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-21T00:00:00Z'))
    })

    it('should reject with 400 an inverted all-day range', async () => {
      queries.findById.mockResolvedValue(allDayEvent())
      await expectHttpError(
        manager.update(user, 10, { startAt: new Date('2026-03-22T00:00:00Z'), endAt: new Date('2026-03-20T00:00:00Z') }),
        HttpStatus.BAD_REQUEST
      )
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should reject with 400 an inverted timed range provided in the same update', async () => {
      queries.findById.mockResolvedValue(timed())
      await expectHttpError(
        manager.update(user, 10, { startAt: new Date('2026-03-10T12:00:00Z'), endAt: new Date('2026-03-10T11:00:00Z') }),
        HttpStatus.BAD_REQUEST
      )
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should convert an all-day event back to timed using the provided dates', async () => {
      queries.findById.mockResolvedValue(allDayEvent())
      await manager.update(user, 10, {
        allDay: false,
        startAt: new Date('2026-03-10T09:00:00Z'),
        endAt: new Date('2026-03-10T10:00:00Z')
      })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(false)
      expect(values.startAt).toEqual(new Date('2026-03-10T09:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-10T10:00:00Z'))
    })

    it('should keep the stored bounds when toggling allDay to false without dates', async () => {
      const existing = allDayEvent()
      queries.findById.mockResolvedValue(existing)
      await manager.update(user, 10, { allDay: false })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(false)
      expect(values.startAt).toEqual(existing.startAt)
      expect(values.endAt).toEqual(existing.endAt)
    })

    it('should throw 404 for an event of another owner (including admins) and never write', async () => {
      queries.findById.mockResolvedValueOnce(undefined).mockResolvedValue(makeEvent({ id: 55 }))
      await expectHttpError(manager.update(user, 55, { title: 'x' }), HttpStatus.NOT_FOUND)
      await expectHttpError(manager.update(admin, 55, { title: 'x' }), HttpStatus.NOT_FOUND)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should throw 404 (not 500) when the event is deleted between the lookup and the write', async () => {
      queries.findById.mockResolvedValue(timed())
      queries.update.mockResolvedValue(undefined)
      await expectHttpError(manager.update(user, 10, { title: 'x' }), HttpStatus.NOT_FOUND)
    })

    it('should return the props of the updated event', async () => {
      queries.findById.mockResolvedValue(timed())
      const res = await manager.update(user, 10, { title: 'Renamed' })
      expect(res).toMatchObject({ id: 10, title: 'Renamed', scope: CALENDAR_SCOPE.PERSONAL })
    })
  })

  describe('busy status and conflicts', () => {
    const slot = { startAt: new Date('2026-03-10T09:30:00Z'), endAt: new Date('2026-03-10T10:30:00Z') }
    const timed = { title: 'New', allDay: false, ...slot }
    const allDay = { title: 'Off', allDay: true, startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-10T00:00:00Z') }
    const conflict = row(3)

    const expectConflict = async (promise: Promise<unknown>) => {
      const error = await promise.then(
        () => undefined,
        (e: unknown) => e
      )
      expect(error).toBeInstanceOf(ConflictException)
      expect((error as ConflictException).getResponse()).toEqual({ code: 'CALENDAR_CONFLICT_WARNING', conflicts: [personalConflict(3)] })
    }

    beforeEach(() => {
      queries.update.mockImplementation(async (id: number, _scope: unknown, values: any) => makeEvent({ id, ...values }))
    })

    describe('create', () => {
      it('should answer 409 with the conflicting events and persist nothing', async () => {
        givenConflicts(conflict)
        await expectConflict(manager.create(user, timed))
        expect(searched()).toEqual([{ ownerId: user.id, ...window(slot.startAt, slot.endAt) }])
        expect(queries.create).not.toHaveBeenCalled()
      })

      it('should create despite the conflict with ignoreConflicts, without persisting that flag', async () => {
        givenConflicts(conflict)
        await expect(manager.create(user, { ...timed, ignoreConflicts: true })).resolves.toMatchObject({ title: 'New', busyStatus: 'busy' })
        expect(queries.create.mock.calls[0][0]).not.toHaveProperty('ignoreConflicts')
      })

      it('should still warn when ignoreConflicts is false', async () => {
        givenConflicts(conflict)
        await expectConflict(manager.create(user, { ...timed, ignoreConflicts: false }))
      })

      it('should create a free event without looking for conflicts', async () => {
        givenConflicts(conflict)
        await expect(manager.create(user, { ...timed, busyStatus: 'free' })).resolves.toMatchObject({ busyStatus: 'free' })
        expect(queries.findConflicts).not.toHaveBeenCalled()
      })

      it('should default an all-day event to free (no conflict)', async () => {
        givenConflicts(conflict)
        await expect(manager.create(user, allDay)).resolves.toMatchObject({ busyStatus: 'free' })
        expect(queries.findConflicts).not.toHaveBeenCalled()
      })

      it('should check a busy all-day event over its normalized UTC range', async () => {
        givenConflicts(conflict)
        await expectConflict(manager.create(user, { ...allDay, busyStatus: 'busy' }))
        expect(searched()).toEqual([{ ownerId: user.id, ...window(new Date('2026-03-10T00:00:00Z'), new Date('2026-03-11T00:00:00Z')) }])
        expect(queries.create).not.toHaveBeenCalled()
      })
    })

    describe('update', () => {
      it('should exclude the updated event from the check', async () => {
        queries.findById.mockResolvedValue(makeEvent())
        await manager.update(user, 10, slot)
        expect(queries.findConflicts).toHaveBeenCalledWith([{ ownerId: user.id, ...window(slot.startAt, slot.endAt) }], 10, undefined)
        expect(queries.update).toHaveBeenCalledTimes(1)
      })

      it.each([
        ['title', { title: 'Renamed' }],
        ['description', { description: 'Other' }],
        ['location', { location: 'Room 2' }],
        ['meetingUrl', { meetingUrl: 'https://example.com/other' }]
      ])('should update only the %s of an already overlapping event without warning', async (_field, dto) => {
        queries.findById.mockResolvedValue(makeEvent())
        givenConflicts(conflict)
        await expect(manager.update(user, 10, dto)).resolves.toMatchObject(dto)
      })

      it('should not warn when the stored time and busyStatus are resent unchanged', async () => {
        const existing = makeEvent()
        queries.findById.mockResolvedValue(existing)
        givenConflicts(conflict)
        const dto = { startAt: new Date(existing.startAt), endAt: new Date(existing.endAt), allDay: false, busyStatus: 'busy' as const }
        await expect(manager.update(user, 10, dto)).resolves.toMatchObject({ busyStatus: 'busy' })
      })

      it('should not warn when the days of a busy all-day event are resent unchanged', async () => {
        queries.findById.mockResolvedValue(
          makeEvent({ allDay: true, startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-11T00:00:00Z') })
        )
        givenConflicts(conflict)
        const dto = { startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-10T00:00:00Z') }
        await manager.update(user, 10, dto)
        expect(queries.findConflicts).not.toHaveBeenCalled()
        expect(queries.update.mock.calls[0][2]).not.toHaveProperty('startAt')
      })

      it.each([
        ['startAt', { startAt: new Date('2026-03-10T08:00:00Z') }],
        ['endAt', { endAt: new Date('2026-03-10T11:00:00Z') }],
        ['allDay (kept busy)', { allDay: true, busyStatus: 'busy' as const }]
      ])('should check the conflicts when %s changes', async (_field, dto) => {
        queries.findById.mockResolvedValue(makeEvent())
        givenConflicts(conflict)
        await expectConflict(manager.update(user, 10, dto))
        expect(queries.update).not.toHaveBeenCalled()
      })

      it('should answer 409 and write nothing when the new time overlaps another event', async () => {
        queries.findById.mockResolvedValue(makeEvent())
        givenConflicts(conflict)
        await expectConflict(manager.update(user, 10, slot))
        expect(queries.update).not.toHaveBeenCalled()
      })

      it('should move an event over another one with ignoreConflicts, without persisting that flag', async () => {
        queries.findById.mockResolvedValue(makeEvent())
        givenConflicts(conflict)
        await expect(manager.update(user, 10, { ...slot, ignoreConflicts: true })).resolves.toMatchObject(slot)
        expect(queries.update.mock.calls[0][2]).not.toHaveProperty('ignoreConflicts')
      })

      it('should preserve the stored busyStatus when allDay does not change', async () => {
        queries.findById.mockResolvedValue(makeEvent({ busyStatus: 'free' }))
        givenConflicts(conflict)
        await manager.update(user, 10, { ...slot, allDay: false })
        expect(queries.update.mock.calls[0][2]).toMatchObject({ busyStatus: 'free' })
        expect(queries.findConflicts).not.toHaveBeenCalled()
      })

      it('should reapply the all-day default (free) when a busy timed event becomes all-day', async () => {
        queries.findById.mockResolvedValue(makeEvent())
        givenConflicts(conflict)
        await manager.update(user, 10, { allDay: true })
        expect(queries.update.mock.calls[0][2]).toMatchObject({ allDay: true, busyStatus: 'free' })
        expect(queries.findConflicts).not.toHaveBeenCalled()
      })

      it('should reapply the timed default (busy) and check when a free all-day event becomes timed', async () => {
        queries.findById.mockResolvedValue(
          makeEvent({ allDay: true, busyStatus: 'free', startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-11T00:00:00Z') })
        )
        givenConflicts(conflict)
        await expectConflict(manager.update(user, 10, { allDay: false, ...slot }))
        expect(queries.update).not.toHaveBeenCalled()
      })

      it('should prefer the provided busyStatus over the default of the new mode', async () => {
        queries.findById.mockResolvedValue(makeEvent())
        givenConflicts(conflict)
        await expectConflict(manager.update(user, 10, { allDay: true, busyStatus: 'busy' }))
        expect(queries.findConflicts).toHaveBeenCalledWith(
          [{ ownerId: user.id, ...window(new Date('2026-03-10T00:00:00Z'), new Date('2026-03-11T00:00:00Z')) }],
          10,
          undefined
        )
      })

      it('should check when a free event is switched to busy', async () => {
        queries.findById.mockResolvedValue(makeEvent({ busyStatus: 'free' }))
        givenConflicts(conflict)
        await expectConflict(manager.update(user, 10, { busyStatus: 'busy' }))
      })
    })

    describe('getConflicts', () => {
      it('should return the conflicts of the current user, excluding the given event', async () => {
        givenConflicts(conflict)
        await expect(manager.getConflicts(admin, { ...slot, allDay: false, excludeEventId: 9 })).resolves.toEqual({
          blocking: false,
          conflicts: [personalConflict(3)]
        })
        expect(queries.findConflicts).toHaveBeenCalledWith([{ ownerId: admin.id, ...window(slot.startAt, slot.endAt) }], 9, undefined)
      })

      it('should return nothing for a free slot, explicit or defaulted by allDay', async () => {
        givenConflicts(conflict)
        await expect(manager.getConflicts(user, { ...slot, allDay: false, busyStatus: 'free' })).resolves.toEqual({
          blocking: false,
          conflicts: []
        })
        await expect(manager.getConflicts(user, { startAt: allDay.startAt, endAt: allDay.endAt, allDay: true })).resolves.toEqual({
          blocking: false,
          conflicts: []
        })
        expect(queries.findConflicts).not.toHaveBeenCalled()
      })

      it('should normalize a busy all-day slot before the check', async () => {
        await manager.getConflicts(user, { startAt: slot.startAt, endAt: slot.endAt, allDay: true, busyStatus: 'busy' })
        expect(searched()).toEqual([{ ownerId: user.id, ...window(new Date('2026-03-10T00:00:00Z'), new Date('2026-03-11T00:00:00Z')) }])
      })
    })
  })

  describe('delete', () => {
    it('should delete an owned event', async () => {
      queries.findById.mockResolvedValue(makeEvent())
      queries.delete.mockResolvedValue(true)
      await expect(manager.delete(user, 10)).resolves.toBeUndefined()
      expect(queries.findById).toHaveBeenCalledWith(10)
      expect(queries.delete).toHaveBeenCalledWith(10, { ownerId: user.id })
    })

    it('should throw 404 for an event of another owner (including admins) and not delete', async () => {
      queries.findById.mockResolvedValueOnce(undefined).mockResolvedValue(makeEvent({ id: 55 }))
      await expectHttpError(manager.delete(user, 55), HttpStatus.NOT_FOUND)
      await expectHttpError(manager.delete(admin, 55), HttpStatus.NOT_FOUND)
      expect(queries.delete).not.toHaveBeenCalled()
    })

    it('should throw 404 (not 500) when the event is deleted between the lookup and the write', async () => {
      queries.findById.mockResolvedValue(makeEvent())
      queries.delete.mockResolvedValue(false)
      await expectHttpError(manager.delete(user, 10), HttpStatus.NOT_FOUND)
    })
  })

  describe('guests and links', () => {
    const slot = { title: 'T', startAt: new Date('2026-03-10T09:00:00Z'), endAt: new Date('2026-03-10T10:00:00Z'), allDay: false }

    it.each([
      ['guest', { id: 7, isGuest: true } as unknown as UserModel],
      ['link', { id: 7, isLink: true } as unknown as UserModel]
    ])('should give no personal calendar to a %s', async (_kind, restricted) => {
      queries.findById.mockResolvedValue(makeEvent())
      await expectHttpError(manager.list(restricted, new Date(), new Date()), HttpStatus.FORBIDDEN)
      await expectHttpError(manager.create(restricted, slot), HttpStatus.FORBIDDEN)
      await expectHttpError(manager.getConflicts(restricted, slot), HttpStatus.FORBIDDEN)
      await expectHttpError(manager.get(restricted, 10), HttpStatus.NOT_FOUND)
      await expectHttpError(manager.update(restricted, 10, { title: 'x' }), HttpStatus.NOT_FOUND)
      await expectHttpError(manager.delete(restricted, 10), HttpStatus.NOT_FOUND)
      expect(queries.create).not.toHaveBeenCalled()
      expect(queries.update).not.toHaveBeenCalled()
      expect(queries.delete).not.toHaveBeenCalled()
    })
  })

  describe('collaborative events', () => {
    const CALENDAR_ID = 3
    const AUTHOR_ID = 99
    const slot = { startAt: new Date('2026-03-10T09:30:00Z'), endAt: new Date('2026-03-10T10:30:00Z') }
    const input = { calendarId: CALENDAR_ID, title: 'New', allDay: false, ...slot }
    const conflict = row(3, CALENDAR_ID)
    const withPermission = (base: UserModel, granted: boolean): UserModel =>
      ({ ...base, havePermission: vi.fn().mockReturnValue(granted) }) as unknown as UserModel
    const plain = () => withPermission(user, false)
    const editAll = () => withPermission(user, true)

    const shared = (overrides: Partial<CalendarEventRow> = {}) =>
      makeEvent({ ownerId: null, calendarId: CALENDAR_ID, createdByUserId: user.id, ...overrides })
    const foreign = () => shared({ createdByUserId: AUTHOR_ID })

    const membership = (role: CalendarRole | null, enabled = true) => {
      membersQueries.findCalendarById.mockResolvedValue({
        id: CALENDAR_ID,
        name: 'Team',
        color: '#aa0000',
        enabled,
        timezone: 'UTC',
        conflictPolicy: 'warn'
      } as any)
      // As the real query: a disabled calendar gives no role unless it is explicitly included.
      membersQueries.findMemberRole.mockImplementation(async (_userId, _calendarId, includeDisabled) => (enabled || includeDisabled ? role : null))
    }

    beforeEach(() => {
      queries.create.mockImplementation(async (values: any) => shared({ ...values }))
      queries.update.mockImplementation(async (id: number, _scope: unknown, values: any) => shared({ id, ...values }))
      queries.delete.mockResolvedValue(true)
    })

    describe('create', () => {
      it.each([
        ['editor', CALENDAR_ROLE.EDITOR],
        ['manager', CALENDAR_ROLE.MANAGER]
      ])('should let an %s create an event without owner', async (_name, role) => {
        membership(role)
        const res = await manager.create(plain(), input)
        expect(queries.create).toHaveBeenCalledWith(
          expect.objectContaining({ ownerId: null, calendarId: CALENDAR_ID, createdByUserId: user.id, updatedByUserId: user.id }),
          undefined
        )
        expect(res).toMatchObject({
          calendarId: CALENDAR_ID,
          calendarName: 'Team',
          calendarColor: '#aa0000',
          role,
          scope: CALENDAR_SCOPE.COLLABORATIVE,
          masked: false,
          canEdit: true,
          canDelete: true,
          createdBy: { id: user.id, login: 'john', fullName: 'John Doe' }
        })
      })

      it.each([
        ['viewer', CALENDAR_ROLE.VIEWER],
        ['free/busy', CALENDAR_ROLE.FREE_BUSY]
      ])('should forbid the creation to a %s', async (_name, role) => {
        membership(role)
        await expectHttpError(manager.create(editAll(), input), HttpStatus.FORBIDDEN)
        expect(queries.create).not.toHaveBeenCalled()
      })

      it('should hide the calendar from a non member, administrators included', async () => {
        membership(null)
        await expectHttpError(manager.create(editAll(), input), HttpStatus.NOT_FOUND)
        await expectHttpError(manager.create(withPermission(admin, true), input), HttpStatus.NOT_FOUND)
        expect(queries.create).not.toHaveBeenCalled()
      })

      it('should answer 404 for an unknown calendar', async () => {
        membersQueries.findCalendarById.mockResolvedValue(undefined)
        await expectHttpError(manager.create(plain(), input), HttpStatus.NOT_FOUND)
      })

      it('should hide a disabled calendar, even from its manager', async () => {
        membership(CALENDAR_ROLE.MANAGER, false)
        await expectHttpError(manager.create(plain(), input), HttpStatus.NOT_FOUND)
      })

      it('should not let an administrator write in a disabled calendar', async () => {
        membership(CALENDAR_ROLE.MANAGER, false)
        await expectHttpError(manager.create(withPermission(admin, true), input), HttpStatus.FORBIDDEN)
        expect(queries.create).not.toHaveBeenCalled()
      })

      it('should check the conflicts of the destination and of the personal calendar', async () => {
        membership(CALENDAR_ROLE.EDITOR)
        givenConflicts(conflict)
        await expect(manager.create(plain(), input)).rejects.toBeInstanceOf(ConflictException)
        expect(searched()).toEqual([
          { calendarId: CALENDAR_ID, ...window(slot.startAt, slot.endAt) },
          { ownerId: user.id, ...window(slot.startAt, slot.endAt) }
        ])
        await expect(manager.create(plain(), { ...input, ignoreConflicts: true })).resolves.toMatchObject({ title: 'New' })
      })
    })

    describe('update and delete', () => {
      it('should let an editor change and delete their own event', async () => {
        membership(CALENDAR_ROLE.EDITOR)
        queries.findById.mockResolvedValue(shared())
        await expect(manager.update(plain(), 10, { title: 'x', calendarId: CALENDAR_ID })).resolves.toMatchObject({ title: 'x', canEdit: true })
        await expect(manager.delete(plain(), 10)).resolves.toBeUndefined()
        expect(queries.update.mock.calls[0][1]).toEqual({ calendarId: CALENDAR_ID })
        expect(queries.delete).toHaveBeenCalledWith(10, { calendarId: CALENDAR_ID })
      })

      it.each([
        ['an editor on the event of someone else', CALENDAR_ROLE.EDITOR, foreign],
        ['an editor on the event of a deleted account', CALENDAR_ROLE.EDITOR, () => shared({ createdByUserId: null })],
        ['a viewer on their own event', CALENDAR_ROLE.VIEWER, shared]
      ])('should forbid %s', async (_name, role, makeRow) => {
        membership(role)
        queries.findById.mockResolvedValue(makeRow())
        await expectHttpError(manager.update(plain(), 10, { title: 'x' }), HttpStatus.FORBIDDEN)
        await expectHttpError(manager.delete(plain(), 10), HttpStatus.FORBIDDEN)
        await expect(manager.get(plain(), 10)).resolves.toMatchObject({ canEdit: false, canDelete: false })
        expect(queries.update).not.toHaveBeenCalled()
        expect(queries.delete).not.toHaveBeenCalled()
      })

      it('should not give the rights of calendar_edit_all to a viewer', async () => {
        membership(CALENDAR_ROLE.VIEWER)
        queries.findById.mockResolvedValue(foreign())
        await expectHttpError(manager.update(editAll(), 10, { title: 'x' }), HttpStatus.FORBIDDEN)
      })

      it.each([
        ['an editor with calendar_edit_all', CALENDAR_ROLE.EDITOR, editAll],
        ['a manager', CALENDAR_ROLE.MANAGER, plain]
      ])('should let %s change and delete the event of someone else', async (_name, role, makeUser) => {
        membership(role)
        queries.findById.mockResolvedValue(foreign())
        const actor = makeUser()
        await expect(manager.update(actor, 10, { title: 'x' })).resolves.toMatchObject({ canEdit: true, canDelete: true })
        await expect(manager.delete(actor, 10)).resolves.toBeUndefined()
        expect(queries.update.mock.calls[0][2]).toMatchObject({ updatedByUserId: user.id })
        expect(queries.update.mock.calls[0][2]).not.toHaveProperty('createdByUserId')
      })

      it('should check calendar_edit_all as the permission', async () => {
        membership(CALENDAR_ROLE.EDITOR)
        queries.findById.mockResolvedValue(foreign())
        const actor = editAll()
        await manager.delete(actor, 10)
        expect(actor.havePermission).toHaveBeenCalledWith(USER_PERMISSION.CALENDAR_EDIT_ALL)
      })

      it.each([
        ['another calendar', 4],
        ['the personal calendar', null]
      ])('should reject with 400 a move to %s', async (_name, calendarId) => {
        membership(CALENDAR_ROLE.MANAGER)
        queries.findById.mockResolvedValue(shared())
        await expectHttpError(manager.update(plain(), 10, { title: 'x', calendarId }), HttpStatus.BAD_REQUEST)
        expect(queries.update).not.toHaveBeenCalled()
      })

      it('should reject with 400 a move of a personal event to a calendar', async () => {
        queries.findById.mockResolvedValue(makeEvent())
        await expectHttpError(manager.update(user, 10, { title: 'x', calendarId: CALENDAR_ID }), HttpStatus.BAD_REQUEST)
        expect(queries.update).not.toHaveBeenCalled()
      })

      it('should check the conflicts of the calendar when the event moves in time', async () => {
        membership(CALENDAR_ROLE.EDITOR)
        queries.findById.mockResolvedValue(shared())
        givenConflicts(conflict)
        await expect(manager.update(plain(), 10, slot)).rejects.toBeInstanceOf(ConflictException)
        expect(queries.findConflicts.mock.calls.map(([, excluded]) => excluded)).toEqual([10, 10])
        expect(queries.update).not.toHaveBeenCalled()
      })

      it.each([
        ['free/busy', CALENDAR_ROLE.FREE_BUSY],
        ['non member', null]
      ])('should not disclose the event to a %s', async (_name, role) => {
        membership(role)
        queries.findById.mockResolvedValue(shared())
        await expectHttpError(manager.get(editAll(), 10), HttpStatus.NOT_FOUND)
        await expectHttpError(manager.update(editAll(), 10, { title: 'x' }), HttpStatus.NOT_FOUND)
        await expectHttpError(manager.delete(editAll(), 10), HttpStatus.NOT_FOUND)
        expect(queries.update).not.toHaveBeenCalled()
        expect(queries.delete).not.toHaveBeenCalled()
      })

      it('should not disclose the content to an administrator who is not a member', async () => {
        membership(null)
        queries.findById.mockResolvedValue(shared())
        await expectHttpError(manager.get(withPermission(admin, true), 10), HttpStatus.NOT_FOUND)
      })

      it('should hide the events of a disabled calendar from its manager', async () => {
        membership(CALENDAR_ROLE.MANAGER, false)
        queries.findById.mockResolvedValue(shared())
        await expectHttpError(manager.get(plain(), 10), HttpStatus.NOT_FOUND)
      })

      it('should give a disabled calendar in read only to an administrator member', async () => {
        membership(CALENDAR_ROLE.MANAGER, false)
        queries.findById.mockResolvedValue(shared())
        const actor = withPermission(admin, true)
        await expect(manager.get(actor, 10)).resolves.toMatchObject({ canEdit: false, canDelete: false })
        await expectHttpError(manager.delete(actor, 10), HttpStatus.FORBIDDEN)
        expect(queries.delete).not.toHaveBeenCalled()
      })
    })

    describe('list', () => {
      const from = new Date('2026-03-01T00:00:00Z')
      const to = new Date('2026-04-01T00:00:00Z')
      const source = (id: number, role: CalendarRole) =>
        ({ id, role, name: `Calendar ${id}`, color: '#000000', enabled: true, timezone: 'UTC', conflictPolicy: 'warn' }) as any

      it('should mask the events of the free/busy calendars only', async () => {
        membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([source(3, CALENDAR_ROLE.FREE_BUSY), source(5, CALENDAR_ROLE.VIEWER)])
        queries.listInRange.mockResolvedValue([shared({ id: 1 }), shared({ id: 2, calendarId: 5 }), makeEvent({ id: 3 })])

        const res = await manager.list(plain(), from, to, ['personal', 3, 5])

        expect(queries.listInRange).toHaveBeenCalledWith(user.id, [3, 5], from, to)
        expect(res[0]).toEqual({
          id: 1,
          calendarId: 3,
          calendarName: 'Calendar 3',
          calendarColor: '#000000',
          startAt: new Date('2026-03-10T09:00:00Z'),
          endAt: new Date('2026-03-10T10:00:00Z'),
          allDay: false,
          busyStatus: 'busy',
          masked: true,
          canEdit: false,
          canDelete: false
        })
        expect(res[1]).toMatchObject({ id: 2, title: 'Meeting', role: CALENDAR_ROLE.VIEWER, masked: false, canEdit: false })
        expect(res[2]).toMatchObject({ id: 3, calendarId: null, role: null, createdBy: null, canEdit: true })
      })

      it('should leave out the personal events when they are not requested', async () => {
        membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([source(3, CALENDAR_ROLE.EDITOR)])
        queries.listInRange.mockResolvedValue([])
        await manager.list(plain(), from, to, [3, 3])
        expect(queries.listInRange).toHaveBeenCalledWith(null, [3], from, to)
      })

      it('should not read the memberships without a calendar id', async () => {
        queries.listInRange.mockResolvedValue([])
        await manager.list(plain(), from, to)
        expect(membersQueries.findCollaborativeSourcesForUser).not.toHaveBeenCalled()
      })

      it.each([
        ['a calendar of others', []],
        ['a disabled calendar of which the user is an editor', [{ ...source(3, CALENDAR_ROLE.EDITOR), enabled: false }]]
      ])('should answer 404 for %s', async (_name, memberships) => {
        membersQueries.findCollaborativeSourcesForUser.mockResolvedValue(memberships)
        await expectHttpError(manager.list(plain(), from, to, ['personal', 3]), HttpStatus.NOT_FOUND)
        expect(queries.listInRange).not.toHaveBeenCalled()
      })

      it('should give no event of a disabled calendar to its manager, without failing the listing', async () => {
        membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([{ ...source(3, CALENDAR_ROLE.MANAGER), enabled: false }])
        queries.listInRange.mockResolvedValue([])
        await expect(manager.list(plain(), from, to, ['personal', 3])).resolves.toEqual([])
        expect(queries.listInRange).toHaveBeenCalledWith(user.id, [], from, to)
      })

      it('should answer 404 for an unknown calendar', async () => {
        membersQueries.findCalendarById.mockResolvedValue(undefined)
        membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([])
        await expectHttpError(manager.list(plain(), from, to, [42]), HttpStatus.NOT_FOUND)
      })
    })
  })

  describe('multi-calendar conflicts', () => {
    const DESTINATION = 3
    const OTHER = 5
    const BLOCK = 8
    const slot = { startAt: new Date('2026-03-10T09:30:00Z'), endAt: new Date('2026-03-10T10:30:00Z') }
    const timed = { title: 'New', allDay: false, ...slot }
    const editor = { ...user, havePermission: vi.fn() } as unknown as UserModel

    const source = (id: number, overrides: Record<string, unknown> = {}) =>
      ({
        id,
        name: `Calendar ${id}`,
        color: '#00000' + id,
        role: CALENDAR_ROLE.EDITOR,
        enabled: true,
        timezone: 'UTC',
        conflictPolicy: 'warn',
        ...overrides
      }) as any

    /* The calendars the user is a member of; any of them can be a destination. */
    const memberOf = (...sources: any[]) => {
      membersQueries.findCollaborativeSourcesForUser.mockResolvedValue(sources)
      membersQueries.findCalendarById.mockImplementation(async (id) => sources.find((s) => s.id === id))
      membersQueries.findMemberRole.mockImplementation(async (_userId, id) => sources.find((s) => s.id === id)?.role ?? null)
    }

    const excludedFromCheck = (...sourceKeys: string[]) =>
      membersQueries.findPreferences.mockResolvedValue(sourceKeys.map((sourceKey) => ({ sourceKey, includeInConflictCheck: false }) as any))

    const searchedKeys = () => searched().map((t) => ('ownerId' in t ? 'personal' : t.calendarId))

    const errorOf = async (promise: Promise<unknown>) =>
      promise.then(
        () => undefined,
        (e: unknown) => (e as ConflictException).getResponse() as { code: string; conflicts: { id: number }[] }
      )

    beforeEach(() => {
      queries.update.mockImplementation(async (id: number, _scope: unknown, values: any) => makeEvent({ id, ...values }))
    })

    it('should check the personal calendar against the calendars of the user', async () => {
      memberOf(source(OTHER))
      givenConflicts(row(1, OTHER))

      await expect(manager.getConflicts(editor, timed)).resolves.toEqual({
        blocking: false,
        conflicts: [{ ...row(1, OTHER), calendarName: 'Calendar 5', calendarColor: '#000005', masked: false }]
      })
      expect(membersQueries.findCollaborativeSourcesForUser).toHaveBeenCalledWith(user.id, false)
      expect(searchedKeys()).toEqual(['personal', OTHER])
      expect(await errorOf(manager.create(editor, timed))).toMatchObject({ code: 'CALENDAR_CONFLICT_WARNING' })
    })

    it('should check a calendar against the personal one and the other ones, the destination once', async () => {
      memberOf(source(DESTINATION), source(OTHER))
      givenConflicts(row(1), row(2, DESTINATION), row(3, OTHER))

      const res = await manager.getConflicts(editor, { ...timed, calendarId: DESTINATION })

      expect(searchedKeys()).toEqual([DESTINATION, 'personal', OTHER])
      expect(res.conflicts.map((c) => c.id)).toEqual([1, 2, 3])
    })

    it('should leave out the calendars excluded by the preferences, never the destination', async () => {
      memberOf(source(DESTINATION), source(OTHER))
      excludedFromCheck('personal', `cal:${DESTINATION}`, `cal:${OTHER}`)

      await manager.getConflicts(editor, { ...timed, calendarId: DESTINATION })
      expect(searchedKeys()).toEqual([DESTINATION])

      queries.findConflicts.mockClear()
      await manager.getConflicts(editor, timed)
      expect(searchedKeys()).toEqual(['personal'])
    })

    it('should refuse an overlap with a block calendar, even with ignoreConflicts', async () => {
      memberOf(source(BLOCK, { conflictPolicy: 'block' }), source(OTHER))
      givenConflicts(row(1, OTHER), row(2, BLOCK))

      // The blocking conflicts are reported first, so that the cap on the results never hides them.
      const res = await manager.getConflicts(editor, timed)
      expect(res.blocking).toBe(true)
      expect(res.conflicts.map((c) => c.id)).toEqual([2, 1])

      for (const ignoreConflicts of [undefined, true]) {
        const error = await errorOf(manager.create(editor, { ...timed, ignoreConflicts }))
        expect(error).toMatchObject({ code: 'CALENDAR_CONFLICT_BLOCKED' })
        expect(error!.conflicts.map((c) => c.id)).toEqual([2, 1])
      }
      expect(queries.create).not.toHaveBeenCalled()

      queries.findById.mockResolvedValue(makeEvent())
      const error = await errorOf(manager.update(editor, 10, { ...slot, ignoreConflicts: true }))
      expect(error).toMatchObject({ code: 'CALENDAR_CONFLICT_BLOCKED' })
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should not block on the policy of the destination when the conflict is elsewhere', async () => {
      memberOf(source(BLOCK, { conflictPolicy: 'block' }))
      givenConflicts(row(1))
      await expect(manager.create(editor, { ...timed, calendarId: BLOCK, ignoreConflicts: true })).resolves.toBeDefined()
    })

    it('should cap the reported conflicts', async () => {
      memberOf(source(BLOCK, { conflictPolicy: 'block' }))
      queries.findConflicts.mockImplementation(async (targets) =>
        Array.from({ length: 20 }, (_, i) => row(i + 1, 'ownerId' in targets[0] ? null : BLOCK))
      )
      const res = await manager.getConflicts(editor, timed)
      expect(res.conflicts).toHaveLength(20)
      expect(res.conflicts.every((c) => c.calendarId === BLOCK)).toBe(true)
    })

    it('should mask the conflicts of a free/busy calendar', async () => {
      memberOf(source(OTHER, { role: CALENDAR_ROLE.FREE_BUSY }))
      givenConflicts(row(1, OTHER))

      const [conflict] = (await manager.getConflicts(editor, timed)).conflicts

      expect(conflict).toMatchObject({ id: 1, masked: true })
      expect(conflict).not.toHaveProperty('title')
      expect(JSON.stringify(await errorOf(manager.create(editor, timed)))).not.toContain('Existing')
    })

    it('should require the right to write in the destination', async () => {
      memberOf(source(OTHER, { role: CALENDAR_ROLE.VIEWER }))
      await expectHttpError(manager.getConflicts(editor, { ...timed, calendarId: OTHER }), HttpStatus.FORBIDDEN)
      await expectHttpError(manager.getConflicts(editor, { ...timed, calendarId: 42 }), HttpStatus.NOT_FOUND)
      expect(queries.findConflicts).not.toHaveBeenCalled()
    })

    it('should let a guest check a calendar without any personal calendar', async () => {
      const guest = { id: 7, isGuest: true } as unknown as UserModel
      memberOf(source(DESTINATION))
      await manager.getConflicts(guest, { ...timed, calendarId: DESTINATION })
      expect(searchedKeys()).toEqual([DESTINATION])
    })

    describe('block calendars and concurrency', () => {
      const lockedIds = () => queries.withLockedCalendars.mock.calls.map(([ids]) => ids)

      beforeEach(() => {
        queries.create.mockImplementation(async (values: any) => makeEvent({ ...values }))
      })

      it('should lock the block calendars, then check and write in their transaction', async () => {
        memberOf(source(BLOCK, { conflictPolicy: 'block' }), source(OTHER), source(DESTINATION, { conflictPolicy: 'block' }))

        await manager.create(editor, { ...timed, calendarId: DESTINATION })

        expect(lockedIds()).toEqual([[DESTINATION, BLOCK]])
        expect(queries.findConflicts.mock.calls.map(([, , tx]) => tx)).toEqual([TX, TX])
        expect(queries.create).toHaveBeenCalledWith(expect.objectContaining({ calendarId: DESTINATION }), TX)
      })

      it('should update in the transaction, excluding the event from the check', async () => {
        memberOf(source(BLOCK, { conflictPolicy: 'block' }))
        queries.findById.mockResolvedValue(makeEvent())

        await manager.update(editor, 10, slot)

        expect(lockedIds()).toEqual([[BLOCK]])
        expect(queries.findConflicts.mock.calls.map(([, excluded, tx]) => [excluded, tx])).toEqual([
          [10, TX],
          [10, TX]
        ])
        expect(queries.update).toHaveBeenCalledWith(10, { ownerId: user.id }, expect.objectContaining(slot), TX)
      })

      it('should fail inside the transaction, so that it is rolled back, on a blocking conflict', async () => {
        memberOf(source(BLOCK, { conflictPolicy: 'block' }))
        givenConflicts(row(1, BLOCK))
        let rolledBack: unknown
        queries.withLockedCalendars.mockImplementation((_ids, work) =>
          work(TX).catch((e: unknown) => {
            rolledBack = e
            throw e
          })
        )

        const error = await errorOf(manager.create(editor, { ...timed, ignoreConflicts: true }))

        expect(error).toMatchObject({ code: 'CALENDAR_CONFLICT_BLOCKED' })
        expect(rolledBack).toBeInstanceOf(ConflictException)
        expect(queries.create).not.toHaveBeenCalled()
      })

      it('should not open a transaction without any block calendar in the check', async () => {
        memberOf(source(OTHER), source(BLOCK, { conflictPolicy: 'block' }))
        excludedFromCheck(`cal:${BLOCK}`)
        givenConflicts(row(1, OTHER))

        expect(await errorOf(manager.create(editor, timed))).toMatchObject({ code: 'CALENDAR_CONFLICT_WARNING' })
        await manager.create(editor, { ...timed, ignoreConflicts: true })

        expect(queries.withLockedCalendars).not.toHaveBeenCalled()
        expect(queries.create).toHaveBeenCalledWith(expect.anything(), undefined)
      })

      it('should not open a transaction when nothing has to be checked', async () => {
        memberOf(source(BLOCK, { conflictPolicy: 'block' }))
        queries.findById.mockResolvedValue(makeEvent())

        await manager.create(editor, { ...timed, busyStatus: 'free' })
        await manager.update(editor, 10, { title: 'x' })
        await manager.getConflicts(editor, timed)

        expect(queries.withLockedCalendars).not.toHaveBeenCalled()
      })
    })

    describe('all-day events and timezones', () => {
      const day = { startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-10T00:00:00Z') }
      const civil = { dayFrom: new Date('2026-03-10T00:00:00Z'), dayTo: new Date('2026-03-11T00:00:00Z') }
      // 21:00 to 22:00 in Sao Paulo on the 9th, which is the 10th in UTC
      const evening = { startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-10T01:00:00Z'), allDay: false }

      it.each([
        ['America/Sao_Paulo', '2026-03-10T03:00:00Z', '2026-03-11T03:00:00Z'],
        ['Asia/Tokyo', '2026-03-09T15:00:00Z', '2026-03-10T15:00:00Z'],
        ['UTC', '2026-03-10T00:00:00Z', '2026-03-11T00:00:00Z']
      ])('should cover the day of %s for an all-day event compared with timed ones', async (timezone, from, to) => {
        await manager.getConflicts(editor, { ...day, allDay: true, busyStatus: 'busy', timezone })
        // All-day events keep comparing their civil days.
        expect(searched()).toEqual([{ ownerId: user.id, from: new Date(from), to: new Date(to), ...civil }])
      })

      it('should read a timed event in the timezone of each calendar holding all-day events', async () => {
        memberOf(source(OTHER, { timezone: 'Asia/Tokyo' }))
        await manager.getConflicts(editor, { ...evening, timezone: 'America/Sao_Paulo' })
        expect(searched()).toEqual([
          {
            ownerId: user.id,
            from: evening.startAt,
            to: evening.endAt,
            dayFrom: new Date('2026-03-09T21:00:00Z'),
            dayTo: new Date('2026-03-09T22:00:00Z')
          },
          {
            calendarId: OTHER,
            from: evening.startAt,
            to: evening.endAt,
            dayFrom: new Date('2026-03-10T09:00:00Z'),
            dayTo: new Date('2026-03-10T10:00:00Z')
          }
        ])
      })

      it('should use the timezone of a collaborative destination, also for the personal events without one in the request', async () => {
        memberOf(source(DESTINATION, { timezone: 'America/Sao_Paulo' }))
        const dayStart = new Date('2026-03-10T03:00:00Z')
        const dayEnd = new Date('2026-03-11T03:00:00Z')

        // The request timezone does not apply to the events of a collaborative calendar.
        await manager.getConflicts(editor, { ...day, allDay: true, busyStatus: 'busy', calendarId: DESTINATION, timezone: 'Asia/Tokyo' })
        expect(searched().map((t) => [t.from, t.to])).toEqual([
          [dayStart, dayEnd],
          [dayStart, dayEnd]
        ])

        queries.findConflicts.mockClear()
        await manager.getConflicts(editor, { ...evening, calendarId: DESTINATION })
        expect(searched().map((t) => t.dayFrom)).toEqual([new Date('2026-03-09T21:00:00Z'), new Date('2026-03-09T21:00:00Z')])
      })

      it('should apply the timezone of the request to the writes', async () => {
        await manager.create(editor, { title: 'Off', ...day, allDay: true, busyStatus: 'busy', timezone: 'Asia/Tokyo' })
        expect(searched()[0].from).toEqual(new Date('2026-03-09T15:00:00Z'))
        expect(queries.create.mock.calls[0][0]).not.toHaveProperty('timezone')

        queries.findConflicts.mockClear()
        queries.findById.mockResolvedValue(makeEvent())
        await manager.update(editor, 10, { ...evening, timezone: 'America/Sao_Paulo' })
        expect(searched()[0].dayFrom).toEqual(new Date('2026-03-09T21:00:00Z'))
        expect(queries.update.mock.calls[0][2]).not.toHaveProperty('timezone')
      })
    })
  })

  describe('preferences', () => {
    const defaults = { visibleInOverlay: true, colorOverride: null, includeInConflictCheck: true, notifyOnEvents: false }
    const stored = { sourceKey: 'cal:3', visibleInOverlay: false, colorOverride: '#123456', includeInConflictCheck: false, notifyOnEvents: true }
    const guest = { id: 7, isGuest: true } as unknown as UserModel

    const calendar = (role: CalendarRole | null, enabled = true) => {
      membersQueries.findCalendarById.mockResolvedValue({ id: 3, name: 'Team', enabled } as any)
      membersQueries.findMemberRole.mockResolvedValue(role)
    }

    it('should list the personal calendar and the enabled calendars of the user', async () => {
      membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([{ id: 3 }, { id: 5 }] as any)
      membersQueries.findPreferences.mockResolvedValue([stored as any])

      await expect(manager.preferences(admin)).resolves.toEqual([
        { sourceKey: 'personal', calendarId: null, ...defaults },
        { ...stored, calendarId: 3 },
        { sourceKey: 'cal:5', calendarId: 5, ...defaults }
      ])
      expect(membersQueries.findCollaborativeSourcesForUser).toHaveBeenCalledWith(admin.id, false)
    })

    it('should list no personal calendar to a guest', async () => {
      membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([{ id: 3 }] as any)
      await expect(manager.preferences(guest)).resolves.toEqual([{ sourceKey: 'cal:3', calendarId: 3, ...defaults }])
    })

    it('should write only the provided values and return the stored preference', async () => {
      calendar(CALENDAR_ROLE.FREE_BUSY)
      membersQueries.findPreferences.mockResolvedValue([stored as any])

      await expect(manager.updatePreference(user, { sourceKey: 'cal:3', colorOverride: '#123456' })).resolves.toEqual({ ...stored, calendarId: 3 })
      expect(membersQueries.upsertPreference).toHaveBeenCalledWith(user.id, 3, { colorOverride: '#123456' })
    })

    it('should write the preference of the personal calendar', async () => {
      membersQueries.findPreferences.mockResolvedValue([{ ...stored, sourceKey: 'personal' } as any])
      await expect(manager.updatePreference(user, { sourceKey: 'personal', visibleInOverlay: false })).resolves.toMatchObject({ calendarId: null })
      expect(membersQueries.upsertPreference).toHaveBeenCalledWith(user.id, null, { visibleInOverlay: false })
    })

    it.each([
      ['the personal calendar to a guest', guest, 'personal' as const, null, true, HttpStatus.FORBIDDEN, 'forbidden'],
      ['a calendar of others', user, 'cal:3' as const, null, true, HttpStatus.NOT_FOUND, 'not_found'],
      ['a disabled calendar, hidden from its members', user, 'cal:3' as const, CALENDAR_ROLE.MANAGER, false, HttpStatus.NOT_FOUND, 'not_found'],
      [
        'a disabled calendar to an administrator member',
        admin,
        'cal:3' as const,
        CALENDAR_ROLE.MANAGER,
        false,
        HttpStatus.FORBIDDEN,
        'calendar_disabled'
      ]
    ])('should refuse %s', async (_name, actor, sourceKey, role, enabled, status, code) => {
      calendar(role, enabled)
      const error = await manager.updatePreference(actor, { sourceKey, visibleInOverlay: false }).then(
        () => undefined,
        (e: unknown) => e as HttpException
      )
      expect(error!.getStatus()).toBe(status)
      expect(error!.getResponse()).toMatchObject({ code })
      expect(membersQueries.upsertPreference).not.toHaveBeenCalled()
    })

    it('should answer 404 when the preference vanished with its calendar', async () => {
      calendar(CALENDAR_ROLE.VIEWER)
      await expectHttpError(manager.updatePreference(user, { sourceKey: 'cal:3', notifyOnEvents: true }), HttpStatus.NOT_FOUND)
    })
  })
})
