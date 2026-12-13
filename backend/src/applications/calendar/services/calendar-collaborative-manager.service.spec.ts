import { HttpException, HttpStatus } from '@nestjs/common'
import { CALENDAR_ROLE } from '../constants/calendar.js'
import type { UserModel } from '../../users/models/user.model.js'
import { MS_PER_DAY } from '../utils/dates.js'
import { CalendarCollaborativeManager } from './calendar-collaborative-manager.service.js'

describe(CalendarCollaborativeManager.name, () => {
  const user = { id: 7, isAdmin: false, havePermission: () => true } as unknown as UserModel
  const admin = { id: 1, isAdmin: true, havePermission: () => true } as unknown as UserModel
  const calendar = {
    id: 5,
    name: 'Team',
    description: null,
    color: '#1c68b0',
    timezone: 'UTC',
    spaceId: null as number | null,
    conflictPolicy: 'warn' as const,
    enabled: true,
    disabledAt: null as Date | null,
    createdByUserId: 7,
    updatedByUserId: 7,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    modifiedAt: null
  }
  const disabled = { ...calendar, enabled: false, disabledAt: new Date('2026-01-02T00:00:00Z') }
  const storedMembers = [
    { userId: 7, groupId: null, role: CALENDAR_ROLE.MANAGER },
    { userId: 8, groupId: null, role: CALENDAR_ROLE.VIEWER },
    { userId: null, groupId: 3, role: CALENDAR_ROLE.EDITOR }
  ]
  const createDto = {
    name: 'Team',
    color: '#1c68b0',
    timezone: 'UTC',
    conflictPolicy: 'warn' as const,
    members: [
      { userId: 7, role: CALENDAR_ROLE.MANAGER },
      { userId: 8, role: CALENDAR_ROLE.VIEWER },
      { groupId: 3, role: CALENDAR_ROLE.EDITOR }
    ]
  }

  const membersQueries = {
    findCollaborativeSourcesForUser: vi.fn(),
    findPreferences: vi.fn(),
    findCalendarById: vi.fn(),
    findCalendarBySpaceId: vi.fn(),
    findMemberRole: vi.fn(),
    findMembers: vi.fn(),
    createCalendar: vi.fn(),
    updateCalendar: vi.fn(),
    replaceMembers: vi.fn(),
    leave: vi.fn(),
    disableCalendar: vi.fn(),
    deleteNow: vi.fn(),
    deleteExpired: vi.fn()
  }
  const usersQueries = { usersWhitelist: vi.fn(), groupsWhitelist: vi.fn(), usersHaveRole: vi.fn() }
  const spacesQueries = { getSpaceAsAdminOrManager: vi.fn() }
  const notifications = { recipients: vi.fn(), membersChanged: vi.fn(), calendarDeleted: vi.fn() }
  const manager = new CalendarCollaborativeManager(membersQueries as any, usersQueries as any, spacesQueries as any, notifications as any)

  const given = (role: number | null, stored: object | null = calendar) => {
    membersQueries.findCalendarById.mockResolvedValue(stored ?? undefined)
    membersQueries.findMemberRole.mockResolvedValue(role)
  }

  const expectError = async (promise: Promise<unknown>, status: HttpStatus, code: string) => {
    const error = await promise.then(
      () => null,
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(HttpException)
    expect((error as HttpException).getStatus()).toBe(status)
    expect((error as HttpException).getResponse()).toMatchObject({ code })
  }

  const expectNoWrite = () => {
    for (const write of ['createCalendar', 'updateCalendar', 'replaceMembers', 'disableCalendar', 'deleteNow', 'leave'] as const) {
      expect(membersQueries[write]).not.toHaveBeenCalled()
    }
  }

  beforeEach(() => {
    vi.resetAllMocks()
    membersQueries.findMembers.mockResolvedValue(storedMembers)
    membersQueries.findPreferences.mockResolvedValue([])
    membersQueries.createCalendar.mockResolvedValue({ status: 'created', id: 5 })
    membersQueries.updateCalendar.mockResolvedValue(true)
    membersQueries.replaceMembers.mockResolvedValue({ status: 'replaced' })
    usersQueries.usersWhitelist.mockResolvedValue([7, 8, 9])
    usersQueries.groupsWhitelist.mockResolvedValue([3, 4])
    usersQueries.usersHaveRole.mockResolvedValue(true)
  })

  describe('listCollaborative', () => {
    it('should give the stored preferences of the user with each calendar', async () => {
      membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([{ ...calendar, role: CALENDAR_ROLE.VIEWER, memberCount: 1 }])
      membersQueries.findPreferences.mockResolvedValue([
        { sourceKey: 'cal:5', visibleInOverlay: false, colorOverride: '#000000', includeInConflictCheck: false, notifyOnEvents: true }
      ])
      await expect(manager.listCollaborative(user)).resolves.toMatchObject([
        { visibleInOverlay: false, colorOverride: '#000000', includeInConflictCheck: false, notifyOnEvents: true }
      ])
      expect(membersQueries.findPreferences).toHaveBeenCalledWith(user.id)
    })

    const source = { ...calendar, spaceId: 2, memberCount: 3 }

    it.each([
      [CALENDAR_ROLE.FREE_BUSY, 'Free/Busy', false, false],
      [CALENDAR_ROLE.VIEWER, 'Viewer', false, false],
      [CALENDAR_ROLE.EDITOR, 'Editor', true, false],
      [CALENDAR_ROLE.MANAGER, 'Manager', true, true]
    ])('should derive the flags of the role %s', async (role, roleLabel, canWrite, isManager) => {
      membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([{ ...source, role }])
      await expect(manager.listCollaborative(user)).resolves.toEqual([
        {
          id: 'cal:5',
          calendarId: 5,
          scope: 'collaborative',
          name: 'Team',
          color: '#1c68b0',
          enabled: true,
          role,
          roleLabel,
          canCreate: canWrite,
          canEdit: canWrite,
          canDelete: canWrite,
          isManager,
          conflictPolicy: 'warn',
          linkedSpaceId: 2,
          memberCount: 3,
          visibleInOverlay: true,
          colorOverride: null,
          includeInConflictCheck: true,
          notifyOnEvents: false
        }
      ])
    })

    it.each([CALENDAR_ROLE.FREE_BUSY, CALENDAR_ROLE.VIEWER, CALENDAR_ROLE.EDITOR])(
      'should not list a disabled calendar to the role %s',
      async (role) => {
        membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([{ ...source, enabled: false, role }])
        await expect(manager.listCollaborative(user)).resolves.toEqual([])
      }
    )

    it('should list a disabled calendar to its manager, without write rights', async () => {
      membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([{ ...source, enabled: false, role: CALENDAR_ROLE.MANAGER }])
      await expect(manager.listCollaborative(user)).resolves.toMatchObject([
        { enabled: false, canCreate: false, canEdit: false, canDelete: false, isManager: true }
      ])
      expect(membersQueries.findCollaborativeSourcesForUser).toHaveBeenLastCalledWith(7, true)
    })

    it('should list the disabled calendars of an administrator, without write rights', async () => {
      membersQueries.findCollaborativeSourcesForUser.mockResolvedValue([{ ...source, enabled: false, role: CALENDAR_ROLE.EDITOR }])
      const [listed] = await manager.listCollaborative(admin)
      expect(membersQueries.findCollaborativeSourcesForUser).toHaveBeenLastCalledWith(1, true)
      expect(listed).toMatchObject({ enabled: false, canCreate: false, canEdit: false, canDelete: false, isManager: true })
    })
  })

  describe('get', () => {
    it.each([CALENDAR_ROLE.VIEWER, CALENDAR_ROLE.EDITOR, CALENDAR_ROLE.MANAGER])('should give the details to the role %s', async (role) => {
      given(role)
      await expect(manager.get(user, 5)).resolves.toMatchObject({ id: 5, role, memberCount: 3, members: storedMembers })
    })

    it('should forbid the details to the free/busy role', async () => {
      given(CALENDAR_ROLE.FREE_BUSY)
      await expectError(manager.get(user, 5), HttpStatus.FORBIDDEN, 'forbidden')
      expect(membersQueries.findMembers).not.toHaveBeenCalled()
    })

    it('should give the details of a disabled calendar to its manager', async () => {
      given(CALENDAR_ROLE.MANAGER, disabled)
      await expect(manager.get(user, 5)).resolves.toMatchObject({ enabled: false, isManager: true })
    })

    it('should hide an unknown calendar, a calendar of others and a disabled calendar', async () => {
      given(null, null)
      await expectError(manager.get(user, 5), HttpStatus.NOT_FOUND, 'not_found')
      given(null)
      await expectError(manager.get(user, 5), HttpStatus.NOT_FOUND, 'not_found')
      given(CALENDAR_ROLE.EDITOR, disabled)
      await expectError(manager.get(user, 5), HttpStatus.NOT_FOUND, 'not_found')
      expect(membersQueries.findMembers).not.toHaveBeenCalled()
    })

    it('should let an administrator read a disabled calendar they are not a member of', async () => {
      given(null, disabled)
      await expect(manager.get(admin, 5)).resolves.toMatchObject({ enabled: false, role: null, roleLabel: null, isManager: true })
      given(null, null)
      await expectError(manager.get(admin, 5), HttpStatus.NOT_FOUND, 'not_found')
    })
  })

  describe('create', () => {
    beforeEach(() => given(CALENDAR_ROLE.MANAGER))

    it('should forbid the creation without the calendar permission', async () => {
      const havePermission = vi.fn().mockReturnValue(false)
      await expectError(manager.create({ id: 7, havePermission } as unknown as UserModel, createDto), HttpStatus.FORBIDDEN, 'forbidden')
      expect(havePermission).toHaveBeenCalledWith('calendar_access')
      expectNoWrite()
    })

    it('should check the whitelists and the managers, then create the calendar with its members', async () => {
      await expect(manager.create(user, createDto)).resolves.toMatchObject({ id: 5, role: CALENDAR_ROLE.MANAGER })
      expect(usersQueries.usersWhitelist).toHaveBeenCalledWith(7)
      expect(usersQueries.groupsWhitelist).toHaveBeenCalledWith(7)
      expect(usersQueries.usersHaveRole).toHaveBeenCalledWith([7], 1)
      expect(membersQueries.createCalendar).toHaveBeenCalledWith(
        {
          name: 'Team',
          description: null,
          color: '#1c68b0',
          timezone: 'UTC',
          conflictPolicy: 'warn',
          spaceId: null,
          createdByUserId: 7,
          updatedByUserId: 7
        },
        createDto.members
      )
      expect(spacesQueries.getSpaceAsAdminOrManager).not.toHaveBeenCalled()
    })

    it('should reject a user or a group outside the whitelists', async () => {
      usersQueries.usersWhitelist.mockResolvedValue([7])
      await expectError(manager.create(user, createDto), HttpStatus.BAD_REQUEST, 'invalid_member')
      usersQueries.usersWhitelist.mockResolvedValue([7, 8])
      usersQueries.groupsWhitelist.mockResolvedValue([])
      await expectError(manager.create(user, createDto), HttpStatus.BAD_REQUEST, 'invalid_member')
      expectNoWrite()
    })

    it('should reject a guest as manager', async () => {
      usersQueries.usersHaveRole.mockResolvedValue(false)
      await expectError(manager.create(user, createDto), HttpStatus.BAD_REQUEST, 'invalid_member')
      expectNoWrite()
    })

    it('should reject a calendar without any active manager', async () => {
      membersQueries.createCalendar.mockResolvedValue({ status: 'no_manager' })
      await expectError(manager.create(user, createDto), HttpStatus.BAD_REQUEST, 'no_manager')
    })

    it('should link an enabled space managed by the user', async () => {
      spacesQueries.getSpaceAsAdminOrManager.mockResolvedValue({ id: 2, enabled: true })
      await manager.create(user, { ...createDto, spaceId: 2 })
      expect(spacesQueries.getSpaceAsAdminOrManager).toHaveBeenCalledWith(user, 2)
      expect(membersQueries.createCalendar).toHaveBeenCalledWith(expect.objectContaining({ spaceId: 2 }), createDto.members)
    })

    it('should reject a space that cannot be linked', async () => {
      const dto = { ...createDto, spaceId: 2 }
      // not a manager of the space
      spacesQueries.getSpaceAsAdminOrManager.mockResolvedValue(null)
      await expectError(manager.create(user, dto), HttpStatus.FORBIDDEN, 'forbidden')
      // unknown space
      await expectError(manager.create(admin, dto), HttpStatus.NOT_FOUND, 'not_found')
      spacesQueries.getSpaceAsAdminOrManager.mockResolvedValue({ id: 2, enabled: false })
      await expectError(manager.create(user, dto), HttpStatus.NOT_FOUND, 'not_found')
      spacesQueries.getSpaceAsAdminOrManager.mockResolvedValue({ id: 2, enabled: true })
      membersQueries.findCalendarBySpaceId.mockResolvedValue({ id: 99 })
      await expectError(manager.create(user, dto), HttpStatus.CONFLICT, 'space_already_linked')
      expectNoWrite()
    })

    it('should answer 409 when a concurrent request linked the space first', async () => {
      spacesQueries.getSpaceAsAdminOrManager.mockResolvedValue({ id: 2, enabled: true })
      membersQueries.findCalendarBySpaceId.mockResolvedValueOnce(undefined).mockResolvedValue({ id: 99 })
      membersQueries.createCalendar.mockRejectedValue(new Error('Duplicate entry'))
      await expectError(manager.create(user, { ...createDto, spaceId: 2 }), HttpStatus.CONFLICT, 'space_already_linked')
    })

    it('should not hide another database error', async () => {
      membersQueries.createCalendar.mockRejectedValue(new Error('connection lost'))
      await expect(manager.create(user, createDto)).rejects.toThrow('connection lost')
    })
  })

  describe('update', () => {
    it('should answer 404 to a non member and 403 to a member who is not a manager', async () => {
      given(null)
      await expectError(manager.update(user, 5, { name: 'x' }), HttpStatus.NOT_FOUND, 'not_found')
      for (const role of [CALENDAR_ROLE.FREE_BUSY, CALENDAR_ROLE.VIEWER, CALENDAR_ROLE.EDITOR]) {
        given(role)
        await expectError(manager.update(user, 5, { name: 'x' }), HttpStatus.FORBIDDEN, 'forbidden')
      }
      given(CALENDAR_ROLE.EDITOR, disabled)
      await expectError(manager.update(user, 5, { enabled: true }), HttpStatus.NOT_FOUND, 'not_found')
      expectNoWrite()
    })

    it('should only write the provided properties', async () => {
      given(CALENDAR_ROLE.MANAGER)
      await manager.update(user, 5, { name: 'Renamed', description: null })
      expect(membersQueries.updateCalendar).toHaveBeenCalledWith(5, {
        name: 'Renamed',
        description: null,
        updatedByUserId: 7,
        modifiedAt: expect.any(Date)
      })
      expect(membersQueries.replaceMembers).not.toHaveBeenCalled()
    })

    it('should check only the added members and the new managers, and write everything at once', async () => {
      given(CALENDAR_ROLE.MANAGER)
      // no whitelist for the stored members: keeping them or removing one needs none
      usersQueries.usersWhitelist.mockResolvedValue([9])
      usersQueries.groupsWhitelist.mockResolvedValue([4])
      const members = [
        { userId: 7, role: CALENDAR_ROLE.MANAGER },
        { userId: 8, role: CALENDAR_ROLE.MANAGER }, // promoted
        { userId: 9, role: CALENDAR_ROLE.EDITOR }, // added
        { groupId: 4, role: CALENDAR_ROLE.VIEWER } // added, the group 3 is removed
      ]
      await manager.update(user, 5, { name: 'Renamed', members })
      expect(usersQueries.usersHaveRole).toHaveBeenCalledWith([8], 1)
      expect(membersQueries.replaceMembers).toHaveBeenCalledWith(5, members, 7, expect.objectContaining({ name: 'Renamed' }))
      expect(membersQueries.updateCalendar).not.toHaveBeenCalled()
    })

    it('should reject an added member outside the whitelist and a promoted guest', async () => {
      given(CALENDAR_ROLE.MANAGER)
      usersQueries.usersWhitelist.mockResolvedValue([])
      await expectError(
        manager.update(user, 5, {
          members: [
            { userId: 7, role: CALENDAR_ROLE.MANAGER },
            { userId: 9, role: CALENDAR_ROLE.VIEWER }
          ]
        }),
        HttpStatus.BAD_REQUEST,
        'invalid_member'
      )
      usersQueries.usersHaveRole.mockResolvedValue(false)
      await expectError(
        manager.update(user, 5, {
          members: [
            { userId: 7, role: CALENDAR_ROLE.MANAGER },
            { userId: 8, role: CALENDAR_ROLE.MANAGER }
          ]
        }),
        HttpStatus.BAD_REQUEST,
        'invalid_member'
      )
      expectNoWrite()
    })

    it('should report the removal of the last manager', async () => {
      given(CALENDAR_ROLE.MANAGER)
      membersQueries.replaceMembers.mockResolvedValue({ status: 'no_manager' })
      await expectError(manager.update(user, 5, { members: [{ userId: 8, role: CALENDAR_ROLE.MANAGER }] }), HttpStatus.BAD_REQUEST, 'no_manager')
    })

    it('should return null when the actor removed their own access', async () => {
      given(CALENDAR_ROLE.MANAGER)
      membersQueries.findMemberRole.mockResolvedValueOnce(CALENDAR_ROLE.MANAGER).mockResolvedValue(null)
      await expect(manager.update(user, 5, { members: [{ userId: 8, role: CALENDAR_ROLE.MANAGER }] })).resolves.toBeNull()
    })

    it('should set the disabling date only when the state changes', async () => {
      given(CALENDAR_ROLE.MANAGER)
      await manager.update(user, 5, { enabled: false })
      expect(membersQueries.updateCalendar).toHaveBeenLastCalledWith(5, expect.objectContaining({ enabled: false, disabledAt: expect.any(Date) }))

      given(CALENDAR_ROLE.MANAGER, disabled)
      await manager.update(user, 5, { enabled: false })
      expect(membersQueries.updateCalendar.mock.lastCall![1]).not.toHaveProperty('disabledAt')

      // a manager can restore a disabled calendar
      await manager.update(user, 5, { enabled: true })
      expect(membersQueries.updateCalendar).toHaveBeenLastCalledWith(5, expect.objectContaining({ enabled: true, disabledAt: null }))
    })

    it('should check a new space link, but not the removal of one', async () => {
      given(CALENDAR_ROLE.MANAGER, { ...calendar, spaceId: 2 })
      await manager.update(user, 5, { spaceId: 2 })
      await manager.update(user, 5, { spaceId: null })
      expect(spacesQueries.getSpaceAsAdminOrManager).not.toHaveBeenCalled()
      expect(membersQueries.updateCalendar).toHaveBeenLastCalledWith(5, expect.objectContaining({ spaceId: null }))

      spacesQueries.getSpaceAsAdminOrManager.mockResolvedValue({ id: 3, enabled: true })
      membersQueries.findCalendarBySpaceId.mockResolvedValue({ id: 99 })
      await expectError(manager.update(user, 5, { spaceId: 3 }), HttpStatus.CONFLICT, 'space_already_linked')
    })

    it('should let an administrator recover a calendar without any manager', async () => {
      given(null)
      membersQueries.findMembers.mockResolvedValue([])
      usersQueries.usersWhitelist.mockResolvedValue([1])
      await expect(manager.update(admin, 5, { members: [{ userId: 1, role: CALENDAR_ROLE.MANAGER }] })).resolves.toMatchObject({ isManager: true })
      expect(membersQueries.replaceMembers).toHaveBeenCalled()
    })
  })

  describe('delete', () => {
    it('should only disable the calendar for a manager, even when deleteNow is asked', async () => {
      given(CALENDAR_ROLE.MANAGER)
      await manager.delete(user, 5, true)
      expect(membersQueries.disableCalendar).toHaveBeenCalledWith(5, 7)
      expect(membersQueries.deleteNow).not.toHaveBeenCalled()
    })

    it('should disable by default and delete now on request for an administrator', async () => {
      given(null)
      await manager.delete(admin, 5)
      expect(membersQueries.disableCalendar).toHaveBeenCalledWith(5, 1)
      membersQueries.deleteNow.mockResolvedValue(true)
      await manager.delete(admin, 5, true)
      expect(membersQueries.deleteNow).toHaveBeenCalledWith(5)
    })

    it('should answer 404 to a non member and 403 to a member who is not a manager', async () => {
      given(null)
      await expectError(manager.delete(user, 5), HttpStatus.NOT_FOUND, 'not_found')
      given(CALENDAR_ROLE.EDITOR)
      await expectError(manager.delete(user, 5), HttpStatus.FORBIDDEN, 'forbidden')
      expectNoWrite()
    })
  })

  describe('notifications', () => {
    const before = [{ userId: 8, role: CALENDAR_ROLE.VIEWER, notifyOnEvents: false }]
    const members = [{ userId: 7, role: CALENDAR_ROLE.MANAGER }]

    beforeEach(() => {
      notifications.recipients.mockResolvedValue(before)
    })

    it('should compare the members of a new calendar with nobody', async () => {
      given(CALENDAR_ROLE.MANAGER)
      await manager.create(user, createDto)
      expect(notifications.membersChanged).toHaveBeenCalledWith(user, { id: 5, name: 'Team' }, [])
    })

    it('should compare the new members with those read before the write', async () => {
      given(CALENDAR_ROLE.MANAGER)
      await manager.update(user, 5, { name: 'Renamed', members })
      expect(notifications.recipients.mock.invocationCallOrder[0]).toBeLessThan(membersQueries.replaceMembers.mock.invocationCallOrder[0])
      expect(notifications.membersChanged).toHaveBeenCalledWith(user, { id: 5, name: 'Renamed' }, before)
    })

    it('should report a calendar disabled by an update as deleted', async () => {
      given(CALENDAR_ROLE.MANAGER)
      await manager.update(user, 5, { enabled: false, members })
      expect(notifications.calendarDeleted).toHaveBeenCalledWith(user, { id: 5, name: 'Team' }, before)
      expect(notifications.membersChanged).not.toHaveBeenCalled()
    })

    it('should not notify the members of a disabled calendar, nor a change of the properties only', async () => {
      given(CALENDAR_ROLE.MANAGER, disabled)
      await manager.update(user, 5, { members })
      given(CALENDAR_ROLE.MANAGER)
      await manager.update(user, 5, { name: 'Renamed' })
      expect(notifications.membersChanged).not.toHaveBeenCalled()
      expect(notifications.calendarDeleted).not.toHaveBeenCalled()
    })

    it('should read the members before a permanent deletion', async () => {
      given(null)
      membersQueries.deleteNow.mockResolvedValue(true)
      await manager.delete(admin, 5, true)
      expect(notifications.recipients.mock.invocationCallOrder[0]).toBeLessThan(membersQueries.deleteNow.mock.invocationCallOrder[0])
      expect(notifications.calendarDeleted).toHaveBeenCalledWith(admin, calendar, before)
    })

    it('should notify a deletion only once', async () => {
      given(CALENDAR_ROLE.MANAGER)
      membersQueries.disableCalendar.mockResolvedValue(true)
      await manager.delete(user, 5)
      expect(notifications.calendarDeleted).toHaveBeenCalledTimes(1)

      // already disabled
      given(CALENDAR_ROLE.MANAGER, disabled)
      membersQueries.disableCalendar.mockResolvedValue(false)
      await manager.delete(user, 5)
      expect(notifications.calendarDeleted).toHaveBeenCalledTimes(1)
    })
  })

  describe('leave', () => {
    it('should remove the direct membership', async () => {
      given(CALENDAR_ROLE.VIEWER)
      membersQueries.leave.mockResolvedValue('left')
      await expect(manager.leave(user, 5)).resolves.toBeUndefined()
      expect(membersQueries.leave).toHaveBeenCalledWith(7, 5)
    })

    it.each([
      ['not_member', 'invalid_member'],
      ['no_manager', 'no_manager']
    ])('should answer 400 when the result is %s', async (status, code) => {
      given(CALENDAR_ROLE.MANAGER)
      membersQueries.leave.mockResolvedValue(status)
      await expectError(manager.leave(user, 5), HttpStatus.BAD_REQUEST, code)
    })

    it('should not leave a disabled calendar, nor a calendar of others', async () => {
      given(CALENDAR_ROLE.VIEWER, disabled)
      await expectError(manager.leave(user, 5), HttpStatus.BAD_REQUEST, 'calendar_disabled')
      given(null)
      await expectError(manager.leave(user, 5), HttpStatus.NOT_FOUND, 'not_found')
      await expectError(manager.leave(admin, 5), HttpStatus.NOT_FOUND, 'not_found')
      expectNoWrite()
    })
  })

  describe('deleteExpiredCalendars', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('should delete the calendars disabled for more than 30 days', async () => {
      const now = new Date('2026-03-31T02:30:00.000Z')
      vi.useFakeTimers({ now })
      membersQueries.deleteExpired.mockResolvedValue(2)
      await manager.deleteExpiredCalendars()
      expect(membersQueries.deleteExpired).toHaveBeenCalledWith(new Date(now.getTime() - 30 * MS_PER_DAY))
    })
  })
})
