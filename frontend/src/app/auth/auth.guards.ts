import { inject } from '@angular/core'
import { ActivatedRouteSnapshot, CanActivateFn, Router, RouterStateSnapshot, UrlTree } from '@angular/router'
import { map, Observable } from 'rxjs'
import { APP_PATH } from '../app.constants'
import { AuthOIDCQueryParams } from './auth.interface'
import { AuthService } from './auth.service'

export const authGuard: CanActivateFn = (route: ActivatedRouteSnapshot, state: RouterStateSnapshot): Observable<boolean | UrlTree> => {
  // Authentication initiated via OIDC callback
  const authFromOIDC = route.queryParams?.oidc ? (route.queryParams as AuthOIDCQueryParams) : undefined
  const auth = inject(AuthService)
  const router = inject(Router)
  return auth.checkUserAuthAndLoad(state.url, authFromOIDC).pipe(
    map((authenticated) => {
      // Back from the OIDC provider on a reloaded page: go where the user was heading
      const returnUrl = authenticated && authFromOIDC ? auth.returnUrl : null
      if (!returnUrl) return authenticated
      auth.returnUrl = null
      return router.parseUrl(returnUrl)
    })
  )
}

export const noAuthGuard: CanActivateFn = () => {
  if (inject(AuthService).isLogged()) {
    return inject(Router).createUrlTree([APP_PATH.HOME])
  }
  return true
}
