import { HttpClient, HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, ActivatedRouteSnapshot, provideRouter, Router, RouterStateSnapshot, UrlTree } from '@angular/router'
import { provideL10nTranslation } from 'angular-l10n'
import { firstValueFrom, Observable, of, throwError } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UserService } from '../applications/users/user.service'
import { Electron } from '../electron/electron.service'
import { LayoutService } from '../layout/layout.service'
import { StoreService } from '../store/store.service'
import { AuthComponent } from './auth.component'
import { RETURN_URL_STORAGE_KEY } from './auth.constants'
import { authGuard } from './auth.guards'
import { AuthService } from './auth.service'
import { toInternalUrl } from './auth.utils'

// The link of a calendar notification e-mail
const LINK = '/calendar?calendarId=3&eventId=12&date=2026-05-20'
const inOneHour = () => Math.floor(Date.now() / 1000) + 3600

describe('return url of the sign-in', () => {
  let user: unknown
  let userService: { loadUser: ReturnType<typeof vi.fn>; initUser: ReturnType<typeof vi.fn>; disconnectWebSocket: () => void }
  let navigate: ReturnType<typeof vi.fn>
  let navigateByUrl: ReturnType<typeof vi.fn>

  const configure = () => {
    TestBed.resetTestingModule()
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
        { provide: HttpClient, useValue: { post: () => of(null) } },
        { provide: Electron, useValue: { enabled: false } },
        { provide: StoreService, useValue: { user: () => user, userImpersonate: () => false, server: { set: vi.fn() }, clean: vi.fn() } },
        { provide: UserService, useValue: userService },
        { provide: LayoutService, useValue: { clean: vi.fn(), sendNotification: vi.fn() } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { authSettings: false } } } }
      ]
    })
    const router = TestBed.inject(Router)
    navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true) as unknown as ReturnType<typeof vi.fn>
    navigateByUrl = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true) as unknown as ReturnType<typeof vi.fn>
    return TestBed.inject(AuthService)
  }

  const guard = (url: string, queryParams: Record<string, string> = {}) =>
    firstValueFrom(
      TestBed.runInInjectionContext(
        () => authGuard({ queryParams } as unknown as ActivatedRouteSnapshot, { url } as RouterStateSnapshot) as Observable<boolean | UrlTree>
      )
    )

  const signIn = () => {
    const component = TestBed.createComponent(AuthComponent).componentInstance
    component.onSubmit()
  }

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    user = null
    userService = { loadUser: vi.fn(), initUser: vi.fn(), disconnectWebSocket: vi.fn() }
  })

  afterEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  it('should keep the destination of a visitor without session and send them to the sign-in', async () => {
    const auth = configure()
    expect(await guard(LINK)).toBe(false)
    expect(navigate).toHaveBeenCalledWith(['auth', 'login'])
    expect(auth.returnUrl).toBe(LINK)
    // still there once the sign-in page is reloaded
    expect(configure().returnUrl).toBe(LINK)
  })

  it('should keep the destination when the server refuses a session that looked valid', async () => {
    const auth = configure()
    auth.refreshExpiration = inOneHour()
    userService.loadUser.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })))
    expect(await guard(LINK)).toBe(false)
    expect(auth.returnUrl).toBe(LINK)
  })

  it('should go to the destination after the sign-in, only once', async () => {
    const auth = configure()
    await guard(LINK)
    vi.spyOn(auth, 'login').mockReturnValue(of({ success: true, message: null }))
    signIn()
    await Promise.resolve()
    expect(navigateByUrl).toHaveBeenCalledWith(LINK)
    expect(auth.returnUrl).toBeNull()
  })

  it('should keep the destination while the second factor is asked', async () => {
    const auth = configure()
    await guard(LINK)
    vi.spyOn(auth, 'login').mockReturnValue(of({ success: true, twoFaEnabled: true, message: null }))
    signIn()
    expect(navigateByUrl).not.toHaveBeenCalled()
    expect(auth.returnUrl).toBe(LINK)
  })

  it('should go home after the sign-in without a destination', () => {
    const auth = configure()
    vi.spyOn(auth, 'login').mockReturnValue(of({ success: true, message: null }))
    signIn()
    expect(navigate).toHaveBeenCalledWith(['home'])
    expect(navigateByUrl).not.toHaveBeenCalled()
  })

  it('should redirect to the destination when coming back from the OIDC provider', async () => {
    configure().returnUrl = LINK
    const auth = configure()
    userService.loadUser.mockReturnValue(of({ user: {} }))
    const oidc = { oidc: 'true', access_expiration: String(inOneHour()), refresh_expiration: String(inOneHour()) }
    const result = await guard(`/?${new URLSearchParams(oidc)}`, oidc)
    expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe(LINK)
    expect(auth.returnUrl).toBeNull()
    // the redirected navigation goes through the guard again
    user = {}
    expect(await guard(LINK)).toBe(true)
  })

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    '/\t/evil.example',
    'javascript:alert(1)',
    'calendar',
    '/',
    '/auth/login',
    '/auth?x=1',
    ''
  ])('should never come back to %j', (url) => {
    expect(toInternalUrl(url)).toBeNull()
    sessionStorage.setItem(RETURN_URL_STORAGE_KEY, url)
    expect(configure().returnUrl).toBeNull()
  })

  it.each([LINK, '/spaces/files/a%20b?select=c', '/authors'])('should accept the internal url %s', (url) => {
    expect(toInternalUrl(url)).toBe(url)
  })
})
