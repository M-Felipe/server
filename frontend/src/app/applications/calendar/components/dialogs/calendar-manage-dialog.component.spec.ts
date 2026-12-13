import { HttpErrorResponse } from '@angular/common/http'
import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { MEMBER_TYPE } from '@sync-in-server/backend/src/applications/users/constants/member'
import { provideL10nTranslation } from 'angular-l10n'
import { of, Subject, throwError } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LayoutService } from '../../../../layout/layout.service'
import { StoreService } from '../../../../store/store.service'
import { UserSearchComponent } from '../../../users/components/utils/user-search.component'
import { MemberModel } from '../../../users/models/member.model'
import { UserService } from '../../../users/user.service'
import type { CalendarCollaborativeSource, CalendarDetailsDto, CalendarMemberDto, CalendarRole } from '../../interfaces/calendar.interface'
import { CalendarStateService } from '../../services/calendar-state.service'
import { makeCollaborativeSource } from '../../testing/calendar-test.utils'
import { CalendarManageDialogComponent } from './calendar-manage-dialog.component'

const ME = { id: 1, login: 'ada', fullName: 'Ada Lovelace', isAdmin: false }

const userMember = (userId: number, role: CalendarRole, name = `User ${userId}`): CalendarMemberDto => ({
  userId,
  groupId: null,
  type: MEMBER_TYPE.USER,
  name,
  login: `user${userId}`,
  role,
  createdAt: '2026-01-01T00:00:00.000Z'
})

const groupMember = (groupId: number, role: CalendarRole): CalendarMemberDto => ({
  userId: null,
  groupId,
  type: MEMBER_TYPE.GROUP,
  name: `Group ${groupId}`,
  login: null,
  role,
  createdAt: '2026-01-01T00:00:00.000Z'
})

const makeDetails = (overrides: Partial<CalendarDetailsDto> = {}): CalendarDetailsDto => ({
  id: 3,
  name: 'Team',
  description: 'Weekly',
  color: '#2f7fd0',
  timezone: 'Europe/Paris',
  spaceId: 7,
  conflictPolicy: 'warn',
  enabled: true,
  disabledAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  modifiedAt: null,
  role: 3,
  roleLabel: 'Manager',
  isManager: true,
  memberCount: 3,
  members: [userMember(1, 3, 'Ada Lovelace'), userMember(2, 1), groupMember(4, 2)],
  ...overrides
})

const searchResult = (id: number, type: MEMBER_TYPE, name: string) =>
  new MemberModel({ id, type, name, login: type === MEMBER_TYPE.USER ? `user${id}` : undefined, description: '' } as MemberModel)

const apiError = (status: number, error: unknown) => throwError(() => new HttpErrorResponse({ status, error }))

describe('CalendarManageDialogComponent', () => {
  const layout = { closeDialog: vi.fn(), sendNotification: vi.fn() }
  const userService = { searchMembers: vi.fn(() => of([])) }
  const state = {
    getCalendar: vi.fn(),
    createCalendar: vi.fn(),
    updateCalendar: vi.fn(),
    deleteCalendar: vi.fn(),
    leaveCalendar: vi.fn(),
    refresh: vi.fn()
  }
  let isAdmin: boolean
  let fixture: ComponentFixture<CalendarManageDialogComponent>
  let host: HTMLElement

  beforeEach(() => {
    vi.clearAllMocks()
    isAdmin = false
    state.getCalendar.mockReturnValue(of(makeDetails()))
    state.createCalendar.mockReturnValue(of(makeDetails()))
    state.updateCalendar.mockReturnValue(of(makeDetails()))
    state.deleteCalendar.mockReturnValue(of(undefined))
    state.leaveCalendar.mockReturnValue(of(undefined))
  })

  function open(source: CalendarCollaborativeSource | null = null) {
    TestBed.configureTestingModule({
      providers: [
        provideL10nTranslation({
          format: 'language',
          providers: [],
          cache: false,
          keySeparator: '|',
          defaultLocale: { language: 'en' },
          schema: [{ locale: { language: 'en' } }]
        }),
        { provide: LayoutService, useValue: layout },
        { provide: CalendarStateService, useValue: state },
        { provide: UserService, useValue: userService },
        { provide: StoreService, useValue: { user: signal({ ...ME, isAdmin }) } }
      ]
    })
    fixture = TestBed.createComponent(CalendarManageDialogComponent)
    fixture.componentInstance.source = source
    fixture.detectChanges()
    host = fixture.nativeElement
  }

  const openEdit = () => open(makeCollaborativeSource(3, { name: 'Team', role: 3, isManager: true }))

  const q = <E extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<E>(selector)!
  const click = (selector: string) => {
    q(selector).click()
    fixture.detectChanges()
  }
  const fill = (selector: string, value: string) => {
    const input = q<HTMLInputElement>(selector)
    input.value = value
    input.dispatchEvent(new Event('input'))
    input.dispatchEvent(new Event('change'))
    fixture.detectChanges()
  }
  const rows = () => [...host.querySelectorAll('[data-member]')].map((el) => el.getAttribute('data-member'))
  const roleSelect = (key: string) => q<HTMLSelectElement>(`[data-member="${key}"] select`)
  const roleValues = (key: string) => [...roleSelect(key).options].map((option) => Number(option.value))
  // Picks a result in the real search component
  const pick = (member: MemberModel) => {
    const search = fixture.debugElement.query(By.directive(UserSearchComponent)).componentInstance as UserSearchComponent
    search.onSelect({ item: member })
    fixture.detectChanges()
  }
  const save = () => q<HTMLButtonElement>('button[type="submit"]')
  const submit = () => {
    q('form').dispatchEvent(new Event('submit'))
    fixture.detectChanges()
  }
  const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((el) => el.textContent!.trim())

  describe('creation', () => {
    it('should open on the settings tab', async () => {
      open()
      // the first tab is activated in a later microtask
      await new Promise((resolve) => setTimeout(resolve))
      fixture.detectChanges()
      expect(q('tab.tab-pane.active')?.querySelector('#calendar-manage-name')).toBeTruthy()
    })

    it('should create a calendar with the creator as manager and the picked members', () => {
      open()
      expect(state.getCalendar).not.toHaveBeenCalled()
      expect(rows()).toEqual(['user:1'])
      expect(roleSelect('user:1').value).toBe('3')
      expect(q<HTMLSelectElement>('#calendar-manage-timezone').value).toBe('UTC')
      expect(save().disabled).toBe(true)

      fill('#calendar-manage-name', '  Roadmap  ')
      pick(searchResult(2, MEMBER_TYPE.USER, 'Bob'))
      pick(searchResult(4, MEMBER_TYPE.GROUP, 'Sales'))
      expect(rows()).toEqual(['group:4', 'user:2', 'user:1'])
      expect(roleSelect('user:2').value).toBe('1')
      fill('[data-member="user:2"] select', '2')
      expect(save().disabled).toBe(false)
      submit()

      expect(state.createCalendar).toHaveBeenCalledWith({
        name: 'Roadmap',
        description: null,
        color: '#2f7fd0',
        timezone: 'UTC',
        conflictPolicy: 'warn',
        members: [
          { groupId: 4, role: 1 },
          { userId: 2, role: 2 },
          { userId: 1, role: 3 }
        ]
      })
      expect(layout.sendNotification).toHaveBeenCalledWith('success', 'calendar_created', 'Roadmap')
      expect(layout.closeDialog).toHaveBeenCalledTimes(1)
    })

    it('should name the search field and exclude the listed members from the search', () => {
      open()
      pick(searchResult(4, MEMBER_TYPE.GROUP, 'Sales'))
      expect(q('.calendar-manage__search input').getAttribute('aria-label')).toBe('calendar_add_member')
      fixture.componentInstance.searchMembers('bo').subscribe()
      expect(userService.searchMembers).toHaveBeenCalledWith({ search: 'bo', ignoreUserIds: [1], ignoreGroupIds: [4] })
    })

    it('should not add the same member twice', () => {
      open()
      pick(searchResult(2, MEMBER_TYPE.USER, 'Bob'))
      pick(searchResult(2, MEMBER_TYPE.USER, 'Bob'))
      expect(rows()).toEqual(['user:2', 'user:1'])
      expect(alerts()).toContain('calendar_error_duplicate_member')
    })

    it.each([
      ['group', MEMBER_TYPE.GROUP, 'group:4'],
      ['personal group', MEMBER_TYPE.PGROUP, 'group:4'],
      ['guest', MEMBER_TYPE.GUEST, 'user:4']
    ])('should not let a %s be a manager', (_label, type, key) => {
      open()
      pick(searchResult(4, type, 'Member'))
      expect(roleValues(key)).toEqual([0, 1, 2])
      expect(roleValues('user:1')).toEqual([0, 1, 2, 3])

      // a forged value is ignored
      const select = roleSelect(key)
      select.appendChild(Object.assign(document.createElement('option'), { value: '3' }))
      select.value = '3'
      select.dispatchEvent(new Event('change'))
      fill('#calendar-manage-name', 'Roadmap')
      submit()
      expect(state.createCalendar.mock.calls[0][0].members[0].role).toBe(1)
    })

    it('should refuse to create a calendar without a manager', () => {
      open()
      fill('#calendar-manage-name', 'Roadmap')
      pick(searchResult(4, MEMBER_TYPE.GROUP, 'Sales'))
      fill('[data-member="user:1"] select', '2')
      expect(save().disabled).toBe(true)
      expect(alerts()).toContain('calendar_error_no_manager')
      submit()
      expect(state.createCalendar).not.toHaveBeenCalled()
    })

    it('should require a name of at most 255 characters and a description of at most 500', () => {
      open()
      fill('#calendar-manage-name', '   ')
      expect(save().disabled).toBe(true)
      fill('#calendar-manage-name', 'x'.repeat(256))
      expect(save().disabled).toBe(true)
      fill('#calendar-manage-name', 'x'.repeat(255))
      expect(save().disabled).toBe(false)
      fill('#calendar-manage-description', 'x'.repeat(501))
      expect(save().disabled).toBe(true)
    })

    it('should send one request only while it is pending', () => {
      const response$ = new Subject<CalendarDetailsDto>()
      state.createCalendar.mockReturnValue(response$)
      open()
      fill('#calendar-manage-name', 'Roadmap')
      submit()
      submit()
      expect(state.createCalendar).toHaveBeenCalledTimes(1)
      expect(save().disabled).toBe(true)
      expect(save().querySelector('.spinner-border')).not.toBeNull()
      expect(layout.closeDialog).not.toHaveBeenCalled()
    })
  })

  describe('edition', () => {
    it('should open on the settings tab once the calendar is received', async () => {
      const response$ = new Subject<CalendarDetailsDto>()
      state.getCalendar.mockReturnValue(response$)
      openEdit()
      expect(q('.calendar-manage__loading')).toBeTruthy()
      response$.next(makeDetails())
      // the first tab is activated in a later microtask
      await new Promise((resolve) => setTimeout(resolve))
      fixture.detectChanges()
      expect(q('tab.tab-pane.active')?.querySelector('#calendar-manage-name')).toBeTruthy()
    })

    it('should show the stored calendar and keep save disabled until something changes', () => {
      openEdit()
      expect(state.getCalendar).toHaveBeenCalledWith(3)
      expect(q<HTMLInputElement>('#calendar-manage-name').value).toBe('Team')
      expect(q<HTMLSelectElement>('#calendar-manage-timezone').value).toBe('Europe/Paris')
      expect(rows()).toEqual(['user:1', 'user:2', 'group:4'])
      expect(q('[data-member="user:2"]').textContent).toContain('user2')
      expect(save().disabled).toBe(true)

      fill('#calendar-manage-name', 'Team 2')
      expect(save().disabled).toBe(false)
      fill('#calendar-manage-name', 'Team')
      expect(save().disabled).toBe(true)
    })

    it('should send only the changed settings, without the members nor the linked space', () => {
      openEdit()
      click('#calendar-manage-policy-block')
      click('#calendar-manage-enabled')
      expect(host.textContent).toContain('calendar_disable_warning')
      submit()
      expect(state.updateCalendar).toHaveBeenCalledWith(3, { conflictPolicy: 'block', enabled: false })
      expect(layout.sendNotification).toHaveBeenCalledWith('success', 'calendar_updated', 'Team')
    })

    it('should send the whole list once members are added, removed or changed', () => {
      openEdit()
      click('[data-member="group:4"] [data-remove]')
      fill('[data-member="user:2"] select', '3')
      pick(searchResult(5, MEMBER_TYPE.USER, 'Eve'))
      submit()
      expect(state.updateCalendar).toHaveBeenCalledWith(3, {
        members: [
          { userId: 5, role: 1 },
          { userId: 1, role: 3 },
          { userId: 2, role: 3 }
        ]
      })
    })

    it('should keep a color which is not in the palette selected', () => {
      state.getCalendar.mockReturnValue(of(makeDetails({ color: '#123456' })))
      openEdit()
      expect(q<HTMLInputElement>('.calendar-swatch__input:checked').value).toBe('#123456')
      expect(save().disabled).toBe(true)
    })

    it('should close when the user can no longer read the calendar after the change', () => {
      state.updateCalendar.mockReturnValue(of(null))
      openEdit()
      fill('#calendar-manage-name', 'Team 2')
      submit()
      expect(layout.closeDialog).toHaveBeenCalled()
    })

    it('should explain a refused creation and stay open', () => {
      state.createCalendar.mockReturnValue(apiError(403, { code: 'forbidden' }))
      open()
      fill('#calendar-manage-name', 'Roadmap')
      submit()
      expect(alerts()).toContain('calendar_error_forbidden')
      expect(layout.closeDialog).not.toHaveBeenCalled()
      expect(layout.sendNotification).not.toHaveBeenCalled()
      expect(save().disabled).toBe(false)
    })

    it('should let a manager enable a disabled calendar again', () => {
      state.getCalendar.mockReturnValue(of(makeDetails({ enabled: false })))
      open(makeCollaborativeSource(3, { name: 'Team', role: 3, isManager: true, enabled: false }))
      expect(q<HTMLInputElement>('#calendar-manage-enabled').checked).toBe(false)
      expect(save().disabled).toBe(true)

      click('#calendar-manage-enabled')
      submit()

      expect(state.updateCalendar).toHaveBeenCalledWith(3, { enabled: true })
      expect(layout.closeDialog).toHaveBeenCalled()
    })

    it('should report a loading failure with a retry', () => {
      state.getCalendar.mockReturnValueOnce(apiError(500, {}))
      openEdit()
      expect(alerts()[0]).toContain('calendar_error_calendar_load')
      expect(host.querySelector('form')).toBeNull()
      expect(host.querySelector('button[type="submit"]')!.hasAttribute('disabled')).toBe(true)
      expect(state.refresh).not.toHaveBeenCalled()

      click('.modal-body [role="alert"] button')
      expect(rows().length).toBe(3)
    })

    it.each([
      [400, { code: 'no_manager' }, 'calendar_error_no_manager'],
      [400, { code: 'invalid_member' }, 'calendar_error_invalid_member'],
      [400, { message: ['members: duplicate_member'] }, 'calendar_error_duplicate_member'],
      [409, { code: 'space_already_linked' }, 'calendar_error_space_linked'],
      [403, { code: 'forbidden' }, 'calendar_error_forbidden'],
      [403, { message: 'Forbidden resource' }, 'calendar_error_forbidden'],
      [400, { code: 'calendar_disabled' }, 'calendar_error_disabled'],
      [500, {}, 'calendar_error_calendar_save']
    ])('should explain a refused save (%i %o) and stay open', (status, body, expected) => {
      state.updateCalendar.mockReturnValue(apiError(status, body))
      openEdit()
      fill('#calendar-manage-name', 'Team 2')
      submit()
      expect(alerts()).toContain(expected)
      expect(layout.closeDialog).not.toHaveBeenCalled()
      expect(save().disabled).toBe(false)

      fill('#calendar-manage-name', 'Team 3')
      expect(alerts()).not.toContain(expected)
    })

    it('should close and reload the list when the calendar no longer exists', () => {
      state.updateCalendar.mockReturnValue(apiError(404, { code: 'not_found' }))
      openEdit()
      fill('#calendar-manage-name', 'Team 2')
      submit()
      expect(layout.sendNotification).toHaveBeenCalledWith('error', 'calendar_error_not_found', 'Team 2')
      expect(state.refresh).toHaveBeenCalled()
      expect(layout.closeDialog).toHaveBeenCalled()
    })
  })

  describe('leave', () => {
    it('should let a member leave without reading the calendar, after a confirmation', () => {
      open(makeCollaborativeSource(3, { name: 'Team', role: 0 }))
      expect(state.getCalendar).not.toHaveBeenCalled()
      expect(host.querySelector('form')).toBeNull()
      expect(state.leaveCalendar).not.toHaveBeenCalled()

      click('[data-confirm]')
      expect(state.leaveCalendar).toHaveBeenCalledWith(3)
      expect(layout.sendNotification).toHaveBeenCalledWith('success', 'calendar_left', 'Team')
      expect(layout.closeDialog).toHaveBeenCalled()
    })

    it('should explain that a membership given by a group cannot be left', () => {
      state.leaveCalendar.mockReturnValue(apiError(400, { code: 'invalid_member' }))
      open(makeCollaborativeSource(3))
      click('[data-confirm]')
      expect(alerts()).toContain('calendar_error_leave_group')
      expect(layout.closeDialog).not.toHaveBeenCalled()
    })

    it('should close on cancel', () => {
      open(makeCollaborativeSource(3))
      click('[data-cancel]')
      expect(state.leaveCalendar).not.toHaveBeenCalled()
      expect(layout.closeDialog).toHaveBeenCalled()
    })

    it('should let a manager leave only when another user manages the calendar', () => {
      openEdit()
      expect(host.querySelector('[data-action="leave"]')).toBeNull()
    })

    it('should let a manager leave when another one stays', () => {
      state.getCalendar.mockReturnValue(of(makeDetails({ members: [userMember(1, 3), userMember(2, 3)] })))
      openEdit()
      click('[data-action="leave"]')
      click('[data-confirm]')
      expect(state.leaveCalendar).toHaveBeenCalledWith(3)
    })

    it('should not offer to leave to an administrator who is not a member', () => {
      isAdmin = true
      state.getCalendar.mockReturnValue(of(makeDetails({ role: null, members: [userMember(2, 3)] })))
      openEdit()
      expect(host.querySelector('[data-action="leave"]')).toBeNull()
    })
  })

  describe('deletion', () => {
    it('should let a manager disable the calendar after a confirmation which can be cancelled', () => {
      openEdit()
      click('[data-action="delete"]')
      expect(q('form').hidden).toBe(true)
      expect(host.textContent).toContain('calendar_disable_warning')
      expect(host.querySelector('#calendar-manage-delete-now')).toBeNull()

      click('[data-cancel]')
      expect(q('form').hidden).toBe(false)
      expect(layout.closeDialog).not.toHaveBeenCalled()

      click('[data-action="delete"]')
      click('[data-confirm]')
      expect(state.deleteCalendar).toHaveBeenCalledWith(3, false)
      expect(layout.sendNotification).toHaveBeenCalledWith('success', 'calendar_disabled_done', 'Team')
      expect(layout.closeDialog).toHaveBeenCalled()
    })

    it('should let an administrator delete the calendar for good', () => {
      isAdmin = true
      openEdit()
      click('[data-action="delete"]')
      click('#calendar-manage-delete-now')
      expect(host.textContent).toContain('calendar_delete_now_warning')
      click('[data-confirm]')
      expect(state.deleteCalendar).toHaveBeenCalledWith(3, true)
      expect(layout.sendNotification).toHaveBeenCalledWith('success', 'calendar_deleted', 'Team')
    })

    it('should only delete a disabled calendar for good, which only an administrator can do', () => {
      state.getCalendar.mockReturnValue(of(makeDetails({ enabled: false })))
      openEdit()
      expect(host.querySelector('[data-action="delete"]')).toBeNull()
      expect(host.querySelector('[data-action="leave"]')).toBeNull()

      TestBed.resetTestingModule()
      isAdmin = true
      openEdit()
      click('[data-action="delete"]')
      const deleteNow = q<HTMLInputElement>('#calendar-manage-delete-now')
      expect(deleteNow.checked).toBe(true)
      expect(deleteNow.disabled).toBe(true)
      click('[data-confirm]')
      expect(state.deleteCalendar).toHaveBeenCalledWith(3, true)
    })

    it('should explain a refused deletion and stay open', () => {
      state.deleteCalendar.mockReturnValue(apiError(403, { code: 'forbidden' }))
      openEdit()
      click('[data-action="delete"]')
      click('[data-confirm]')
      expect(alerts()).toContain('calendar_error_forbidden')
      expect(layout.closeDialog).not.toHaveBeenCalled()
      expect(q<HTMLButtonElement>('[data-confirm]').disabled).toBe(false)
    })
  })
})
