import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { provideL10nTranslation } from 'angular-l10n'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ADMIN_MENU } from '../../applications/admin/admin.constants'
import { CALENDAR_MENU } from '../../applications/calendar/calendar.constants'
import { SEARCH_MENU } from '../../applications/search/search.constants'
import { SPACES_MENU } from '../../applications/spaces/spaces.constants'
import { SYNC_MENU } from '../../applications/sync/sync.constants'
import { USER_MENU } from '../../applications/users/user.constants'
import { UserService } from '../../applications/users/user.service'
import { AuthService } from '../../auth/auth.service'
import { StoreService } from '../../store/store.service'
import type { AppMenu } from '../layout.interfaces'
import { LayoutService } from '../layout.service'
import { NavbarSearchService } from '../navbar/services/navbar-search.service'
import { SideBarLeftComponent } from './sidebar.left.component'

const APP_MENUS: AppMenu[] = [SPACES_MENU, CALENDAR_MENU, SEARCH_MENU, SYNC_MENU, USER_MENU, ADMIN_MENU]

// The regular web user: no desktop sync permission, not an administrator
const REGULAR_USER_MENUS = [SPACES_MENU, CALENDAR_MENU, SEARCH_MENU, USER_MENU]

describe('SideBarLeftComponent shortcuts', () => {
  let visible: AppMenu[]
  let isElectron: boolean
  let isImpersonated: boolean

  beforeEach(() => {
    visible = REGULAR_USER_MENUS
    isElectron = false
    isImpersonated = false
  })

  function render() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideL10nTranslation({
          format: 'language',
          providers: [],
          cache: false,
          keySeparator: '|',
          defaultLocale: { language: 'en' },
          schema: [{ locale: { language: 'en' } }]
        }),
        {
          provide: StoreService,
          useValue: {
            user: signal({ id: 1 }),
            userImpersonate: signal(isImpersonated),
            isElectronApp: signal(isElectron),
            clientSyncs: signal([])
          }
        },
        {
          provide: UserService,
          // permissions are decided by the service: only the visibility flags matter here
          useValue: { setMenusVisibility: vi.fn(() => APP_MENUS.forEach((menu) => (menu.hide = !visible.includes(menu)))) }
        },
        { provide: AuthService, useValue: { logout: vi.fn() } },
        { provide: LayoutService, useValue: { isSmallerMediumScreen: () => false } },
        { provide: NavbarSearchService, useValue: {} }
      ]
    })
    const fixture = TestBed.createComponent(SideBarLeftComponent)
    fixture.detectChanges()
    const host = fixture.nativeElement as HTMLElement
    return {
      shortcuts: host.querySelectorAll('.apps-shortcuts .app-shortcut').length,
      logout: host.querySelector<HTMLButtonElement>('.apps-shortcuts [aria-label="Logout"]'),
      authService: TestBed.inject(AuthService)
    }
  }

  it('should keep the logout shortcut for a regular user with 4 application shortcuts', () => {
    const { shortcuts, logout, authService } = render()
    expect(logout).not.toBeNull()
    expect(shortcuts).toBe(5)

    logout.click()
    expect(authService.logout).toHaveBeenCalledTimes(1)
  })

  it('should have no room for the logout shortcut with 5 application shortcuts (administrator)', () => {
    visible = [...REGULAR_USER_MENUS, ADMIN_MENU]
    const { shortcuts, logout } = render()
    expect(logout).toBeNull()
    expect(shortcuts).toBe(5)
  })

  it.each([
    ['the desktop app', () => (isElectron = true)],
    ['an impersonated session', () => (isImpersonated = true)]
  ])('should not offer the logout shortcut in %s', (_context, arrange) => {
    arrange()
    expect(render().logout).toBeNull()
  })
})
