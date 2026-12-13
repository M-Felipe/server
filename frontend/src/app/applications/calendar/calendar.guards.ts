import { inject } from '@angular/core'
import { CanActivateFn, Router } from '@angular/router'
import { USER_PERMISSION } from '@sync-in-server/backend/src/applications/users/constants/user'
import { APP_PATH } from '../../app.constants'
import { UserService } from '../users/user.service'

/* The calendar needs the calendar access permission; links never have access (a guest only reaches the calendars they are a member of) */
export const calendarPermissionGuard: CanActivateFn = () => {
  const userService = inject(UserService)
  const user = userService.user
  if (user && !user.isLink && userService.userHavePermission(USER_PERMISSION.CALENDAR)) {
    return true
  }
  return inject(Router).createUrlTree([APP_PATH.HOME])
}
