import { HttpStatus, RequestMethod } from '@nestjs/common'
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js'
import { Test, TestingModule } from '@nestjs/testing'
import type { Mocked } from 'vitest'
import { USER_PERMISSION, USER_ROLE } from '../users/constants/user.js'
import { UserHavePermission } from '../users/decorators/permissions.decorator.js'
import { UserHaveRole } from '../users/decorators/roles.decorator.js'
import type { UserModel } from '../users/models/user.model.js'
import { CalendarCollaborativeController } from './calendar-collaborative.controller.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import { CalendarCollaborativeManager } from './services/calendar-collaborative-manager.service.js'

describe(CalendarCollaborativeController.name, () => {
  let controller: CalendarCollaborativeController
  let manager: Mocked<CalendarCollaborativeManager>

  const user = { id: 7 } as unknown as UserModel
  const calendar = { id: 5, name: 'Team' } as any
  const prototype = CalendarCollaborativeController.prototype

  const managerMock = {
    listCollaborative: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    leave: vi.fn()
  } as unknown as Mocked<CalendarCollaborativeManager>

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CalendarCollaborativeController],
      providers: [{ provide: CalendarCollaborativeManager, useValue: managerMock }]
    }).compile()
    controller = module.get(CalendarCollaborativeController)
    manager = module.get(CalendarCollaborativeManager)
  })

  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('should forward the reads to the manager', async () => {
    manager.listCollaborative.mockResolvedValue([])
    manager.get.mockResolvedValue(calendar)
    await expect(controller.listCollaborative(user)).resolves.toEqual([])
    await expect(controller.get(user, 5)).resolves.toBe(calendar)
    expect(manager.listCollaborative).toHaveBeenCalledWith(user)
    expect(manager.get).toHaveBeenCalledWith(user, 5)
  })

  it('should forward the writes to the manager', async () => {
    const createDto = { name: 'Team' } as any
    const updateDto = { name: 'Renamed' }
    manager.create.mockResolvedValue(calendar)
    manager.update.mockResolvedValue(calendar)
    await expect(controller.create(user, createDto)).resolves.toBe(calendar)
    await expect(controller.update(user, 5, updateDto)).resolves.toBe(calendar)
    await controller.delete(user, 5, { deleteNow: true })
    await controller.leave(user, 5)
    expect(manager.create).toHaveBeenCalledWith(user, createDto)
    expect(manager.update).toHaveBeenCalledWith(user, 5, updateDto)
    expect(manager.delete).toHaveBeenCalledWith(user, 5, true)
    expect(manager.leave).toHaveBeenCalledWith(user, 5)
  })

  it.each([
    ['listCollaborative', RequestMethod.GET, `${CALENDAR_ROUTE.CALENDARS}/${CALENDAR_ROUTE.COLLABORATIVE}`],
    ['create', RequestMethod.POST, CALENDAR_ROUTE.CALENDARS],
    ['get', RequestMethod.GET, `${CALENDAR_ROUTE.CALENDARS}/:id`],
    ['update', RequestMethod.PUT, `${CALENDAR_ROUTE.CALENDARS}/:id`],
    ['delete', RequestMethod.DELETE, `${CALENDAR_ROUTE.CALENDARS}/:id`],
    ['leave', RequestMethod.POST, `${CALENDAR_ROUTE.CALENDARS}/:id/${CALENDAR_ROUTE.LEAVE}`]
  ] as const)('%s is mapped to the expected HTTP method and path', (name, method, path) => {
    expect(Reflect.getMetadata(METHOD_METADATA, prototype[name])).toBe(method)
    expect(Reflect.getMetadata(PATH_METADATA, prototype[name])).toBe(path)
  })

  it('delete and leave respond with 204 No Content', () => {
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, prototype.delete)).toBe(HttpStatus.NO_CONTENT)
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, prototype.leave)).toBe(HttpStatus.NO_CONTENT)
  })

  it('requires calendar_access, and calendar_admin with the user role to create', () => {
    expect(Reflect.getMetadata(PATH_METADATA, CalendarCollaborativeController)).toBe(CALENDAR_ROUTE.BASE)
    expect(Reflect.getMetadata(UserHavePermission.KEY, CalendarCollaborativeController)).toBe(USER_PERMISSION.CALENDAR)
    expect(Reflect.getMetadata(UserHavePermission.KEY, prototype.create)).toBe(USER_PERMISSION.CALENDAR_ADMIN)
    expect(Reflect.getMetadata(UserHaveRole.KEY, prototype.create)).toBe(USER_ROLE.USER)
    for (const name of ['listCollaborative', 'get', 'update', 'delete', 'leave'] as const) {
      expect(Reflect.getMetadata(UserHavePermission.KEY, prototype[name])).toBeUndefined()
    }
  })
})
