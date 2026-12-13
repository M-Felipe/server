import { TestBed } from '@angular/core/testing'
import { ActivatedRouteSnapshot, provideRouter, RouterStateSnapshot, UrlTree } from '@angular/router'
import { USER_PERMISSION } from '@sync-in-server/backend/src/applications/users/constants/user'
import { Socket } from 'ngx-socket-io'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LayoutService } from '../../layout/layout.service'
import { StoreService } from '../../store/store.service'
import { NotificationsService } from '../notifications/notifications.service'
import type { UserType } from '../users/interfaces/user.interface'
import { calendarPermissionGuard } from './calendar.guards'

// The real UserService (and its permission rule) is used; only its transport dependencies are replaced
const makeUser = (overrides: Partial<UserType> = {}): UserType =>
  ({ id: 1, isAdmin: false, isUser: true, isGuest: false, isLink: false, applications: [], ...overrides }) as UserType

describe('calendarPermissionGuard', () => {
  let store: StoreService

  const run = (): boolean | UrlTree =>
    TestBed.runInInjectionContext(() => calendarPermissionGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot)) as boolean | UrlTree

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Socket, useValue: { on: vi.fn(), removeListener: vi.fn(), ioSocket: {} } },
        { provide: LayoutService, useValue: {} },
        { provide: NotificationsService, useValue: {} }
      ]
    })
    store = TestBed.inject(StoreService)
  })

  it('should allow a user with the calendar access permission', () => {
    store.user.set(makeUser({ applications: [USER_PERMISSION.CALENDAR] }))
    expect(run()).toBe(true)
  })

  it('should allow an administrator without an explicit permission', () => {
    store.user.set(makeUser({ isAdmin: true, isUser: false }))
    expect(run()).toBe(true)
  })

  it('should redirect to home a user with the personal space permission but without calendar access', () => {
    store.user.set(makeUser({ applications: [USER_PERMISSION.PERSONAL_SPACE, USER_PERMISSION.WEBDAV] }))
    const result = run()
    expect(result).toBeInstanceOf(UrlTree)
    expect(result.toString()).toBe('/home')
  })

  it('should redirect to home a guest, even with the permission', () => {
    store.user.set(makeUser({ isGuest: true, isUser: false, applications: [USER_PERMISSION.CALENDAR] }))
    expect(run().toString()).toBe('/home')
  })

  it('should redirect to home a share link user, even with the permission', () => {
    store.user.set(makeUser({ isLink: true, isUser: false, applications: [USER_PERMISSION.CALENDAR] }))
    expect(run().toString()).toBe('/home')
  })

  it('should redirect to home an administrator that is a link user', () => {
    store.user.set(makeUser({ isAdmin: true, isLink: true }))
    expect(run().toString()).toBe('/home')
  })

  it('should redirect to home when no user is loaded', () => {
    store.user.set(null)
    expect(run().toString()).toBe('/home')
  })
})
