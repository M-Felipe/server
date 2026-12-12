import { Routes } from '@angular/router'
import { CALENDAR_PATH } from './calendar.constants'
import { calendarPermissionGuard } from './calendar.guards'

export const calendarRoutes: Routes = [
  {
    path: CALENDAR_PATH.BASE,
    canActivate: [calendarPermissionGuard],
    data: { navbarViewSearch: true },
    loadComponent: () => import('./components/calendar.component').then((c) => c.CalendarComponent)
  }
]
