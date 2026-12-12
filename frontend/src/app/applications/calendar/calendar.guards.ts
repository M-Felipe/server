import { inject } from '@angular/core'
import { CanActivateFn, Router } from '@angular/router'
import { USER_PERMISSION } from '@sync-in-server/backend/src/applications/users/constants/user'
import { APP_PATH } from '../../app.constants'
import { UserService } from '../users/user.service'

/* The personal calendar needs the personal space permission; link and guest users never have access */
export const calendarPermissionGuard: CanActivateFn = () => {
  const userService = inject(UserService)
  const user = userService.user
  if (user && !user.isLink && !user.isGuest && userService.userHavePermission(USER_PERMISSION.PERSONAL_SPACE)) {
    return true
  }
  return inject(Router).createUrlTree([APP_PATH.HOME])
}
