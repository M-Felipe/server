import { HttpStatus, RequestMethod } from '@nestjs/common'
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js'
import { Test, TestingModule } from '@nestjs/testing'
import type { Mocked } from 'vitest'
import { USER_PERMISSION } from '../users/constants/user.js'
import { UserHavePermission } from '../users/decorators/permissions.decorator.js'
import type { UserModel } from '../users/models/user.model.js'
import { CalendarController } from './calendar.controller.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import { PERSONAL_CALENDAR } from './constants/calendar.js'
import { CalendarManager } from './services/calendar-manager.service.js'

describe(CalendarController.name, () => {
  let controller: CalendarController
  let manager: Mocked<CalendarManager>

  const user = { id: 7 } as unknown as UserModel
  const event = { id: 10, title: 'Meeting' } as any

  const managerMock = {
    calendars: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getConflicts: vi.fn(),
    preferences: vi.fn(),
    updatePreference: vi.fn()
  } as unknown as Mocked<CalendarManager>

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CalendarController],
      providers: [{ provide: CalendarManager, useValue: managerMock }]
    }).compile()
    controller = module.get(CalendarController)
    manager = module.get(CalendarManager)
  })

  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('should be defined', () => {
    expect(controller).toBeDefined()
  })

  it('calendars returns the manager result for the user', async () => {
    manager.calendars.mockResolvedValue([PERSONAL_CALENDAR])
    await expect(controller.calendars(user)).resolves.toEqual([PERSONAL_CALENDAR])
    expect(manager.calendars).toHaveBeenCalledTimes(1)
    expect(manager.calendars).toHaveBeenCalledWith(user)
  })

  it('list forwards the user and the from/to window', async () => {
    const query = { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-04-01T00:00:00Z') }
    manager.list.mockResolvedValue([event])
    await expect(controller.list(user, query)).resolves.toEqual([event])
    expect(manager.list).toHaveBeenCalledTimes(1)
    expect(manager.list).toHaveBeenCalledWith(user, query.from, query.to, undefined)
  })

  it('list forwards the requested calendars', async () => {
    const query = { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-04-01T00:00:00Z'), calendarIds: ['personal' as const, 3] }
    manager.list.mockResolvedValue([])
    await controller.list(user, query)
    expect(manager.list).toHaveBeenCalledWith(user, query.from, query.to, ['personal', 3])
  })

  it('get forwards the user and the event id', async () => {
    manager.get.mockResolvedValue(event)
    await expect(controller.get(user, 10)).resolves.toBe(event)
    expect(manager.get).toHaveBeenCalledWith(user, 10)
  })

  it('create forwards the user and the DTO', async () => {
    const dto = {
      title: 'Meeting',
      startAt: new Date('2026-03-10T09:00:00Z'),
      endAt: new Date('2026-03-10T10:00:00Z'),
      allDay: false
    }
    manager.create.mockResolvedValue(event)
    await expect(controller.create(user, dto)).resolves.toBe(event)
    expect(manager.create).toHaveBeenCalledWith(user, dto)
  })

  it('update forwards the user, the id and the DTO', async () => {
    const dto = { title: 'Renamed' }
    manager.update.mockResolvedValue(event)
    await expect(controller.update(user, 10, dto)).resolves.toBe(event)
    expect(manager.update).toHaveBeenCalledWith(user, 10, dto)
  })

  it('delete forwards the user and the id and resolves with no content', async () => {
    manager.delete.mockResolvedValue(undefined)
    await expect(controller.delete(user, 10, {})).resolves.toBeUndefined()
    expect(manager.delete).toHaveBeenCalledWith(user, 10, undefined)
    await controller.delete(user, 10, { notifyMembers: true })
    expect(manager.delete).toHaveBeenLastCalledWith(user, 10, true)
  })

  it('getConflicts forwards the user and the DTO', async () => {
    const dto = { startAt: new Date('2026-03-10T09:00:00Z'), endAt: new Date('2026-03-10T10:00:00Z'), allDay: false }
    manager.getConflicts.mockResolvedValue({ conflicts: [] })
    await expect(controller.getConflicts(user, dto)).resolves.toEqual({ conflicts: [] })
    expect(manager.getConflicts).toHaveBeenCalledWith(user, dto)
  })

  it('forwards the preferences calls', async () => {
    const dto = { sourceKey: 'personal' as const, visibleInOverlay: false }
    manager.preferences.mockResolvedValue([])
    manager.updatePreference.mockResolvedValue(event)
    await expect(controller.preferences(user)).resolves.toEqual([])
    await expect(controller.updatePreference(user, dto)).resolves.toBe(event)
    expect(manager.preferences).toHaveBeenCalledWith(user)
    expect(manager.updatePreference).toHaveBeenCalledWith(user, dto)
  })

  it('the conflicts query answers 200 (it creates nothing)', () => {
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, CalendarController.prototype.getConflicts)).toBe(HttpStatus.OK)
  })

  it.each([
    ['calendars', RequestMethod.GET, CALENDAR_ROUTE.CALENDARS],
    ['preferences', RequestMethod.GET, CALENDAR_ROUTE.PREFERENCES],
    ['updatePreference', RequestMethod.PUT, CALENDAR_ROUTE.PREFERENCES],
    ['getConflicts', RequestMethod.POST, `${CALENDAR_ROUTE.EVENTS}/${CALENDAR_ROUTE.CONFLICTS}`],
    ['list', RequestMethod.GET, CALENDAR_ROUTE.EVENTS],
    ['get', RequestMethod.GET, `${CALENDAR_ROUTE.EVENTS}/:id`],
    ['create', RequestMethod.POST, CALENDAR_ROUTE.EVENTS],
    ['update', RequestMethod.PATCH, `${CALENDAR_ROUTE.EVENTS}/:id`],
    ['delete', RequestMethod.DELETE, `${CALENDAR_ROUTE.EVENTS}/:id`]
  ] as const)('%s is mapped to the expected HTTP method and path', (name, method, path) => {
    const handler = CalendarController.prototype[name]
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method)
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path)
  })

  it('delete responds with 204 No Content', () => {
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, CalendarController.prototype.delete)).toBe(HttpStatus.NO_CONTENT)
  })

  it('requires the calendar_access permission', () => {
    expect(Reflect.getMetadata(UserHavePermission.KEY, CalendarController)).toBe(USER_PERMISSION.CALENDAR)
  })

  it('is mounted on the calendar base route', () => {
    expect(Reflect.getMetadata(PATH_METADATA, CalendarController)).toBe(CALENDAR_ROUTE.BASE)
  })
})
