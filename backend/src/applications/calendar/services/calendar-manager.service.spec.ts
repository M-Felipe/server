import { ConflictException, HttpException, HttpStatus } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import type { Mocked } from 'vitest'
import type { UserModel } from '../../users/models/user.model.js'
import { CALENDAR_SCOPE, PERSONAL_CALENDAR } from '../constants/calendar.js'
import type { CalendarEvent } from '../schemas/calendar-event.interface.js'
import { CalendarManager } from './calendar-manager.service.js'
import { CalendarQueries } from './calendar-queries.service.js'

describe(CalendarManager.name, () => {
  let manager: CalendarManager
  let queries: Mocked<CalendarQueries>

  const user = { id: 7, isAdmin: false } as unknown as UserModel
  const admin = { id: 1, isAdmin: true } as unknown as UserModel

  const createdAt = new Date('2026-01-01T00:00:00Z')

  const makeEvent = (overrides: Partial<CalendarEvent> = {}): CalendarEvent => ({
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

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CalendarManager,
        {
          provide: CalendarQueries,
          useValue: {
            findPersonalById: vi.fn(),
            listPersonal: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
            findPersonalConflicts: vi.fn()
          }
        }
      ]
    }).compile()
    manager = module.get(CalendarManager)
    queries = module.get(CalendarQueries)
  })

  beforeEach(() => {
    vi.resetAllMocks()
    // default: the created/updated row echoes the persisted values
    queries.create.mockImplementation(async (values: any) => makeEvent({ ...values }))
    queries.findPersonalConflicts.mockResolvedValue([])
  })

  it('should be defined', () => {
    expect(manager).toBeDefined()
  })

  describe('calendars', () => {
    it('should return only the personal calendar', () => {
      expect(manager.calendars(user)).toEqual([PERSONAL_CALENDAR])
      expect(manager.calendars(admin)).toEqual([PERSONAL_CALENDAR])
    })
  })

  describe('list', () => {
    it('should delegate the window to the queries for the current user and map the results', async () => {
      const from = new Date('2026-03-01T00:00:00Z')
      const to = new Date('2026-04-01T00:00:00Z')
      queries.listPersonal.mockResolvedValue([makeEvent({ id: 1 }), makeEvent({ id: 2, title: 'Other' })])

      const res = await manager.list(user, from, to)

      expect(queries.listPersonal).toHaveBeenCalledTimes(1)
      expect(queries.listPersonal).toHaveBeenCalledWith(user.id, from, to)
      expect(res.map((e) => e.id)).toEqual([1, 2])
      expect(res[0]).toMatchObject({ scope: CALENDAR_SCOPE.PERSONAL, canEdit: true, canDelete: true })
    })

    it('should return an empty list when there is no event', async () => {
      queries.listPersonal.mockResolvedValue([])
      await expect(manager.list(user, new Date(), new Date())).resolves.toEqual([])
    })

    it('should expose only the public props (no owner or audit fields)', async () => {
      queries.listPersonal.mockResolvedValue([makeEvent()])
      const [res] = await manager.list(user, new Date(), new Date())
      expect(Object.keys(res).sort()).toEqual(
        [
          'id',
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
      queries.findPersonalById.mockResolvedValue(makeEvent())
      const res = await manager.get(user, 10)
      expect(queries.findPersonalById).toHaveBeenCalledWith(user.id, 10)
      expect(res).toMatchObject({ id: 10, title: 'Meeting', scope: CALENDAR_SCOPE.PERSONAL })
    })

    it('should throw 404 when the event does not belong to the user', async () => {
      queries.findPersonalById.mockResolvedValue(undefined)
      await expectHttpError(manager.get(user, 99), HttpStatus.NOT_FOUND)
    })

    it('should throw 404 for an administrator reading another user event and scope the lookup to the admin id', async () => {
      queries.findPersonalById.mockResolvedValue(undefined)
      await expectHttpError(manager.get(admin, 10), HttpStatus.NOT_FOUND)
      expect(queries.findPersonalById).toHaveBeenCalledWith(admin.id, 10)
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
      expect(queries.create).toHaveBeenCalledWith({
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
      })
    })

    it('should default missing optional fields to null', async () => {
      await manager.create(user, { title: 'T', startAt: base.startAt, endAt: base.endAt, allDay: false })
      expect(queries.create).toHaveBeenCalledWith(expect.objectContaining({ description: null, location: null, meetingUrl: null }))
    })

    it('should use the user id (not an admin flag) as owner when an admin creates', async () => {
      await manager.create(admin, base)
      expect(queries.create).toHaveBeenCalledWith(expect.objectContaining({ ownerId: admin.id, calendarId: null }))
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
      queries.update.mockImplementation(async (id: number, ownerId: number, values: any) => makeEvent({ id, ownerId, ...values }))
    })

    it('should update only the title and preserve every other field', async () => {
      const existing = timed()
      queries.findPersonalById.mockResolvedValue(existing)

      await manager.update(user, 10, { title: 'Renamed' })

      expect(queries.findPersonalById).toHaveBeenCalledWith(user.id, 10)
      expect(queries.update).toHaveBeenCalledTimes(1)
      const [id, ownerId, values] = queries.update.mock.calls[0]
      expect(id).toBe(10)
      expect(ownerId).toBe(user.id)
      expect(values).toEqual({
        title: 'Renamed',
        startAt: existing.startAt,
        endAt: existing.endAt,
        allDay: false,
        busyStatus: 'busy',
        updatedByUserId: user.id,
        modifiedAt: expect.any(Date)
      })
      expect(values).not.toHaveProperty('description')
      expect(values).not.toHaveProperty('location')
      expect(values).not.toHaveProperty('meetingUrl')
    })

    it('should allow clearing nullable fields with null', async () => {
      queries.findPersonalById.mockResolvedValue(timed())
      await manager.update(user, 10, { description: null, location: null, meetingUrl: null })
      const values = queries.update.mock.calls[0][2]
      expect(values).toMatchObject({ description: null, location: null, meetingUrl: null })
    })

    it('should set updatedByUserId to the user and never move the event to another calendar', async () => {
      queries.findPersonalById.mockResolvedValue(makeEvent({ updatedByUserId: 99, createdByUserId: 99 }))
      await manager.update(user, 10, { title: 'x' })
      const values = queries.update.mock.calls[0][2]
      expect(values.updatedByUserId).toBe(user.id)
      expect(values).not.toHaveProperty('ownerId')
      expect(values).not.toHaveProperty('calendarId')
      expect(values).not.toHaveProperty('createdByUserId')
      expect(queries.update.mock.calls[0][1]).toBe(user.id)
    })

    it('should update a single date and keep the other one', async () => {
      const existing = timed()
      queries.findPersonalById.mockResolvedValue(existing)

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
      queries.findPersonalById.mockResolvedValue(timed())
      await expectHttpError(manager.update(user, 10, { endAt: new Date('2026-03-10T09:00:00Z') }), HttpStatus.BAD_REQUEST)
      await expectHttpError(manager.update(user, 10, { endAt: new Date('2026-03-10T08:00:00Z') }), HttpStatus.BAD_REQUEST)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should reject with 400 when a new startAt is not before the stored endAt', async () => {
      queries.findPersonalById.mockResolvedValue(timed())
      await expectHttpError(manager.update(user, 10, { startAt: new Date('2026-03-10T10:00:00Z') }), HttpStatus.BAD_REQUEST)
      await expectHttpError(manager.update(user, 10, { startAt: new Date('2026-03-10T11:00:00Z') }), HttpStatus.BAD_REQUEST)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should reject with 400 when both dates are provided and endAt <= startAt', async () => {
      queries.findPersonalById.mockResolvedValue(timed())
      await expectHttpError(
        manager.update(user, 10, { startAt: new Date('2026-03-10T10:00:00Z'), endAt: new Date('2026-03-10T10:00:00Z') }),
        HttpStatus.BAD_REQUEST
      )
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should convert a timed event to all-day, normalizing the stored bounds', async () => {
      queries.findPersonalById.mockResolvedValue(makeEvent({ startAt: new Date('2026-03-10T09:00:00Z'), endAt: new Date('2026-03-12T10:00:00Z') }))
      await manager.update(user, 10, { allDay: true })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(true)
      expect(values.startAt).toEqual(new Date('2026-03-10T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-13T00:00:00Z'))
    })

    it('should convert a same-day timed event to a one-day all-day event', async () => {
      queries.findPersonalById.mockResolvedValue(timed())
      await manager.update(user, 10, { allDay: true })
      const values = queries.update.mock.calls[0][2]
      expect(values.startAt).toEqual(new Date('2026-03-10T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-11T00:00:00Z'))
    })

    it('should normalize provided dates when the event is (or becomes) all-day', async () => {
      queries.findPersonalById.mockResolvedValue(timed())
      await manager.update(user, 10, { allDay: true, startAt: new Date('2026-03-20T15:00:00Z'), endAt: new Date('2026-03-22T01:00:00Z') })
      const values = queries.update.mock.calls[0][2]
      expect(values.startAt).toEqual(new Date('2026-03-20T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-23T00:00:00Z'))
    })

    it('should normalize new dates on an already all-day event without changing allDay', async () => {
      queries.findPersonalById.mockResolvedValue(allDayEvent())
      await manager.update(user, 10, { startAt: new Date('2026-03-12T18:00:00Z'), endAt: new Date('2026-03-14T02:00:00Z') })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(true)
      expect(values.startAt).toEqual(new Date('2026-03-12T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-15T00:00:00Z'))
    })

    it('should not shift stored all-day bounds twice when only the title changes', async () => {
      const existing = allDayEvent()
      queries.findPersonalById.mockResolvedValue(existing)
      await manager.update(user, 10, { title: 'Holiday' })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(true)
      expect(values.startAt).toEqual(existing.startAt)
      expect(values.endAt).toEqual(existing.endAt)
    })

    it('should not shift the stored end twice when allDay is re-sent as true on an all-day event', async () => {
      const existing = allDayEvent()
      queries.findPersonalById.mockResolvedValue(existing)
      await manager.update(user, 10, { allDay: true })
      const values = queries.update.mock.calls[0][2]
      expect(values.startAt).toEqual(existing.startAt)
      expect(values.endAt).toEqual(existing.endAt)
    })

    it('should keep the other stored bound unchanged when updating one date of an all-day event', async () => {
      const existing = makeEvent({
        allDay: true,
        startAt: new Date('2026-03-10T00:00:00Z'),
        endAt: new Date('2026-03-13T00:00:00Z')
      })
      queries.findPersonalById.mockResolvedValue(existing)
      await manager.update(user, 10, { endAt: new Date('2026-03-15T08:00:00Z') })
      const values = queries.update.mock.calls[0][2]
      expect(values.startAt).toEqual(existing.startAt)
      expect(values.endAt).toEqual(new Date('2026-03-16T00:00:00Z'))
    })

    it('should reject with 400 when normalization leaves endAt <= startAt (new start after stored all-day end)', async () => {
      queries.findPersonalById.mockResolvedValue(allDayEvent())
      await expectHttpError(manager.update(user, 10, { startAt: new Date('2026-03-11T05:00:00Z') }), HttpStatus.BAD_REQUEST)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should reject with 400 when an all-day endAt falls before the start day', async () => {
      queries.findPersonalById.mockResolvedValue(allDayEvent())
      // end day 2026-03-09 → normalized end 2026-03-10T00:00Z, equal to the stored start
      await expectHttpError(manager.update(user, 10, { endAt: new Date('2026-03-09T12:00:00Z') }), HttpStatus.BAD_REQUEST)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should accept an all-day update where both dates are the same day', async () => {
      queries.findPersonalById.mockResolvedValue(allDayEvent())
      await manager.update(user, 10, { startAt: new Date('2026-03-20T00:00:00Z'), endAt: new Date('2026-03-20T00:00:00Z') })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(true)
      expect(values.startAt).toEqual(new Date('2026-03-20T00:00:00Z'))
      expect(values.endAt).toEqual(new Date('2026-03-21T00:00:00Z'))
    })

    it('should reject with 400 an inverted all-day range', async () => {
      queries.findPersonalById.mockResolvedValue(allDayEvent())
      await expectHttpError(
        manager.update(user, 10, { startAt: new Date('2026-03-22T00:00:00Z'), endAt: new Date('2026-03-20T00:00:00Z') }),
        HttpStatus.BAD_REQUEST
      )
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should reject with 400 an inverted timed range provided in the same update', async () => {
      queries.findPersonalById.mockResolvedValue(timed())
      await expectHttpError(
        manager.update(user, 10, { startAt: new Date('2026-03-10T12:00:00Z'), endAt: new Date('2026-03-10T11:00:00Z') }),
        HttpStatus.BAD_REQUEST
      )
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should convert an all-day event back to timed using the provided dates', async () => {
      queries.findPersonalById.mockResolvedValue(allDayEvent())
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
      queries.findPersonalById.mockResolvedValue(existing)
      await manager.update(user, 10, { allDay: false })
      const values = queries.update.mock.calls[0][2]
      expect(values.allDay).toBe(false)
      expect(values.startAt).toEqual(existing.startAt)
      expect(values.endAt).toEqual(existing.endAt)
    })

    it('should throw 404 for an event of another owner (including admins) and never write', async () => {
      queries.findPersonalById.mockResolvedValue(undefined)
      await expectHttpError(manager.update(user, 55, { title: 'x' }), HttpStatus.NOT_FOUND)
      await expectHttpError(manager.update(admin, 55, { title: 'x' }), HttpStatus.NOT_FOUND)
      expect(queries.findPersonalById).toHaveBeenNthCalledWith(1, user.id, 55)
      expect(queries.findPersonalById).toHaveBeenNthCalledWith(2, admin.id, 55)
      expect(queries.update).not.toHaveBeenCalled()
    })

    it('should throw 404 (not 500) when the event is deleted between the lookup and the write', async () => {
      queries.findPersonalById.mockResolvedValue(timed())
      queries.update.mockResolvedValue(undefined)
      await expectHttpError(manager.update(user, 10, { title: 'x' }), HttpStatus.NOT_FOUND)
    })

    it('should return the props of the updated event', async () => {
      queries.findPersonalById.mockResolvedValue(timed())
      const res = await manager.update(user, 10, { title: 'Renamed' })
      expect(res).toMatchObject({ id: 10, title: 'Renamed', scope: CALENDAR_SCOPE.PERSONAL })
    })
  })

  describe('busy status and conflicts', () => {
    const slot = { startAt: new Date('2026-03-10T09:30:00Z'), endAt: new Date('2026-03-10T10:30:00Z') }
    const timed = { title: 'New', allDay: false, ...slot }
    const allDay = { title: 'Off', allDay: true, startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-10T00:00:00Z') }
    const conflict = {
      id: 3,
      title: 'Existing',
      startAt: new Date('2026-03-10T09:00:00Z'),
      endAt: new Date('2026-03-10T10:00:00Z'),
      allDay: false
    }

    const expectConflict = async (promise: Promise<unknown>) => {
      const error = await promise.then(
        () => undefined,
        (e: unknown) => e
      )
      expect(error).toBeInstanceOf(ConflictException)
      expect((error as ConflictException).getResponse()).toEqual({ code: 'CALENDAR_CONFLICT_WARNING', conflicts: [conflict] })
    }

    beforeEach(() => {
      queries.update.mockImplementation(async (id: number, ownerId: number, values: any) => makeEvent({ id, ownerId, ...values }))
    })

    describe('create', () => {
      it('should answer 409 with the conflicting events and persist nothing', async () => {
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expectConflict(manager.create(user, timed))
        expect(queries.findPersonalConflicts).toHaveBeenCalledWith(user.id, slot.startAt, slot.endAt, undefined)
        expect(queries.create).not.toHaveBeenCalled()
      })

      it('should create despite the conflict with ignoreConflicts, without persisting that flag', async () => {
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expect(manager.create(user, { ...timed, ignoreConflicts: true })).resolves.toMatchObject({ title: 'New', busyStatus: 'busy' })
        expect(queries.create.mock.calls[0][0]).not.toHaveProperty('ignoreConflicts')
      })

      it('should still warn when ignoreConflicts is false', async () => {
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expectConflict(manager.create(user, { ...timed, ignoreConflicts: false }))
      })

      it('should create a free event without looking for conflicts', async () => {
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expect(manager.create(user, { ...timed, busyStatus: 'free' })).resolves.toMatchObject({ busyStatus: 'free' })
        expect(queries.findPersonalConflicts).not.toHaveBeenCalled()
      })

      it('should default an all-day event to free (no conflict)', async () => {
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expect(manager.create(user, allDay)).resolves.toMatchObject({ busyStatus: 'free' })
        expect(queries.findPersonalConflicts).not.toHaveBeenCalled()
      })

      it('should check a busy all-day event over its normalized UTC range', async () => {
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expectConflict(manager.create(user, { ...allDay, busyStatus: 'busy' }))
        expect(queries.findPersonalConflicts).toHaveBeenCalledWith(
          user.id,
          new Date('2026-03-10T00:00:00Z'),
          new Date('2026-03-11T00:00:00Z'),
          undefined
        )
        expect(queries.create).not.toHaveBeenCalled()
      })
    })

    describe('update', () => {
      it('should exclude the updated event from the check', async () => {
        queries.findPersonalById.mockResolvedValue(makeEvent())
        await manager.update(user, 10, slot)
        expect(queries.findPersonalConflicts).toHaveBeenCalledWith(user.id, slot.startAt, slot.endAt, 10)
        expect(queries.update).toHaveBeenCalledTimes(1)
      })

      it.each([
        ['title', { title: 'Renamed' }],
        ['description', { description: 'Other' }],
        ['location', { location: 'Room 2' }],
        ['meetingUrl', { meetingUrl: 'https://example.com/other' }]
      ])('should update only the %s of an already overlapping event without warning', async (_field, dto) => {
        queries.findPersonalById.mockResolvedValue(makeEvent())
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expect(manager.update(user, 10, dto)).resolves.toMatchObject(dto)
      })

      it('should not warn when the stored time and busyStatus are resent unchanged', async () => {
        const existing = makeEvent()
        queries.findPersonalById.mockResolvedValue(existing)
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        const dto = { startAt: new Date(existing.startAt), endAt: new Date(existing.endAt), allDay: false, busyStatus: 'busy' as const }
        await expect(manager.update(user, 10, dto)).resolves.toMatchObject({ busyStatus: 'busy' })
      })

      it('should not warn when the days of a busy all-day event are resent unchanged', async () => {
        queries.findPersonalById.mockResolvedValue(
          makeEvent({ allDay: true, startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-11T00:00:00Z') })
        )
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        const dto = { startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-10T00:00:00Z') }
        await expect(manager.update(user, 10, dto)).resolves.toMatchObject({ allDay: true })
      })

      it.each([
        ['startAt', { startAt: new Date('2026-03-10T08:00:00Z') }],
        ['endAt', { endAt: new Date('2026-03-10T11:00:00Z') }],
        ['allDay (kept busy)', { allDay: true, busyStatus: 'busy' as const }]
      ])('should check the conflicts when %s changes', async (_field, dto) => {
        queries.findPersonalById.mockResolvedValue(makeEvent())
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expectConflict(manager.update(user, 10, dto))
        expect(queries.update).not.toHaveBeenCalled()
      })

      it('should answer 409 and write nothing when the new time overlaps another event', async () => {
        queries.findPersonalById.mockResolvedValue(makeEvent())
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expectConflict(manager.update(user, 10, slot))
        expect(queries.update).not.toHaveBeenCalled()
      })

      it('should move an event over another one with ignoreConflicts, without persisting that flag', async () => {
        queries.findPersonalById.mockResolvedValue(makeEvent())
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expect(manager.update(user, 10, { ...slot, ignoreConflicts: true })).resolves.toMatchObject(slot)
        expect(queries.update.mock.calls[0][2]).not.toHaveProperty('ignoreConflicts')
      })

      it('should preserve the stored busyStatus when allDay does not change', async () => {
        queries.findPersonalById.mockResolvedValue(makeEvent({ busyStatus: 'free' }))
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await manager.update(user, 10, { ...slot, allDay: false })
        expect(queries.update.mock.calls[0][2]).toMatchObject({ busyStatus: 'free' })
        expect(queries.findPersonalConflicts).not.toHaveBeenCalled()
      })

      it('should reapply the all-day default (free) when a busy timed event becomes all-day', async () => {
        queries.findPersonalById.mockResolvedValue(makeEvent())
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await manager.update(user, 10, { allDay: true })
        expect(queries.update.mock.calls[0][2]).toMatchObject({ allDay: true, busyStatus: 'free' })
        expect(queries.findPersonalConflicts).not.toHaveBeenCalled()
      })

      it('should reapply the timed default (busy) and check when a free all-day event becomes timed', async () => {
        queries.findPersonalById.mockResolvedValue(
          makeEvent({ allDay: true, busyStatus: 'free', startAt: new Date('2026-03-10T00:00:00Z'), endAt: new Date('2026-03-11T00:00:00Z') })
        )
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expectConflict(manager.update(user, 10, { allDay: false, ...slot }))
        expect(queries.update).not.toHaveBeenCalled()
      })

      it('should prefer the provided busyStatus over the default of the new mode', async () => {
        queries.findPersonalById.mockResolvedValue(makeEvent())
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expectConflict(manager.update(user, 10, { allDay: true, busyStatus: 'busy' }))
        expect(queries.findPersonalConflicts).toHaveBeenCalledWith(user.id, new Date('2026-03-10T00:00:00Z'), new Date('2026-03-11T00:00:00Z'), 10)
      })

      it('should check when a free event is switched to busy', async () => {
        queries.findPersonalById.mockResolvedValue(makeEvent({ busyStatus: 'free' }))
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expectConflict(manager.update(user, 10, { busyStatus: 'busy' }))
      })
    })

    describe('getConflicts', () => {
      it('should return the conflicts of the current user, excluding the given event', async () => {
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expect(manager.getConflicts(admin, { ...slot, allDay: false, excludeEventId: 9 })).resolves.toEqual({ conflicts: [conflict] })
        expect(queries.findPersonalConflicts).toHaveBeenCalledWith(admin.id, slot.startAt, slot.endAt, 9)
      })

      it('should return nothing for a free slot, explicit or defaulted by allDay', async () => {
        queries.findPersonalConflicts.mockResolvedValue([conflict])
        await expect(manager.getConflicts(user, { ...slot, allDay: false, busyStatus: 'free' })).resolves.toEqual({ conflicts: [] })
        await expect(manager.getConflicts(user, { startAt: allDay.startAt, endAt: allDay.endAt, allDay: true })).resolves.toEqual({ conflicts: [] })
        expect(queries.findPersonalConflicts).not.toHaveBeenCalled()
      })

      it('should normalize a busy all-day slot before the check', async () => {
        await manager.getConflicts(user, { startAt: slot.startAt, endAt: slot.endAt, allDay: true, busyStatus: 'busy' })
        expect(queries.findPersonalConflicts).toHaveBeenCalledWith(
          user.id,
          new Date('2026-03-10T00:00:00Z'),
          new Date('2026-03-11T00:00:00Z'),
          undefined
        )
      })
    })
  })

  describe('delete', () => {
    it('should delete an owned event', async () => {
      queries.findPersonalById.mockResolvedValue(makeEvent())
      queries.delete.mockResolvedValue(true)
      await expect(manager.delete(user, 10)).resolves.toBeUndefined()
      expect(queries.findPersonalById).toHaveBeenCalledWith(user.id, 10)
      expect(queries.delete).toHaveBeenCalledWith(10, user.id)
    })

    it('should throw 404 for an event of another owner (including admins) and not delete', async () => {
      queries.findPersonalById.mockResolvedValue(undefined)
      await expectHttpError(manager.delete(user, 55), HttpStatus.NOT_FOUND)
      await expectHttpError(manager.delete(admin, 55), HttpStatus.NOT_FOUND)
      expect(queries.findPersonalById).toHaveBeenNthCalledWith(2, admin.id, 55)
      expect(queries.delete).not.toHaveBeenCalled()
    })

    it('should throw 404 (not 500) when the event is deleted between the lookup and the write', async () => {
      queries.findPersonalById.mockResolvedValue(makeEvent())
      queries.delete.mockResolvedValue(false)
      await expectHttpError(manager.delete(user, 10), HttpStatus.NOT_FOUND)
    })
  })
})
