import { HttpErrorResponse } from '@angular/common/http'
import { AfterViewInit, Component, effect, ElementRef, inject, viewChildren } from '@angular/core'
import { Router } from '@angular/router'
import { LucideCheck, LucideDynamicIcon, LucideInfo, LucideSearch, LucideTrash, LucideX } from '@lucide/angular'
import { NOTIFICATION_APP } from '@sync-in-server/backend/src/applications/notifications/constants/notifications'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective } from 'angular-l10n'
import { AutoResizeDirective } from '../../../../common/directives/auto-resize.directive'
import { TimeAgoPipe } from '../../../../common/pipes/time-ago.pipe'
import { LayoutService } from '../../../../layout/layout.service'
import { StoreService } from '../../../../store/store.service'
import { CALENDAR_PATH } from '../../../calendar/calendar.constants'
import { resolveIntlLocale } from '../../../calendar/utils/calendar-view.utils'
import { SPACES_PATH } from '../../../spaces/spaces.constants'
import { UserAvatarComponent } from '../../../users/components/utils/user-avatar.component'
import { NotificationModel } from '../../models/notification.model'
import { NotificationsService } from '../../notifications.service'

@Component({
  selector: 'app-notifications',
  imports: [L10nTranslateDirective, AutoResizeDirective, LucideDynamicIcon, TimeAgoPipe, UserAvatarComponent],
  templateUrl: 'notifications.component.html'
})
export class NotificationsComponent implements AfterViewInit {
  private readonly notificationsHtml = viewChildren<ElementRef<HTMLElement>>('notificationsHtml')
  protected readonly store = inject(StoreService)
  protected readonly icons = { LucideCheck, LucideX, LucideSearch, LucideTrash, LucideInfo }
  private readonly router = inject(Router)
  private readonly locale = inject<L10nLocale>(L10N_LOCALE)
  private readonly layout = inject(LayoutService)
  private readonly notificationsService = inject(NotificationsService)
  private observer!: IntersectionObserver

  constructor() {
    // Re-observe the elements if notifications array has changes
    effect(() => {
      this.store.unreadNotifications()
      this.notificationsHtml()
      setTimeout(() => this.observeUnreadNotifications(), 0)
    })
  }

  ngAfterViewInit(): void {
    this.observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const element = entry.target as HTMLElement
            const notificationIndex = this.notificationsHtml().findIndex((el) => el.nativeElement === element)
            if (notificationIndex !== -1) {
              const notification = this.store.notifications()[notificationIndex]
              if (notification && !notification.wasRead) {
                notification.wasRead = true
                notification.soonRead = true
                this.store.notifications.update((notifications) => [...notifications])
                this.observer.unobserve(element)
                setTimeout(() => this.wasRead(notification), 2000)
              }
            }
          }
        })
      },
      {
        threshold: 0.5
      }
    )
  }

  removeAll() {
    this.notificationsService.deleteNotification().subscribe({
      next: () => this.store.notifications.set([]),
      error: (e: HttpErrorResponse) => this.layout.sendNotification('error', 'Notifications', 'Unable to delete', e)
    })
  }

  remove(notification: NotificationModel) {
    this.notificationsService.deleteNotification(notification.id).subscribe({
      next: () =>
        this.store.notifications.update((notifications: NotificationModel[]) => {
          return notifications.filter((n) => notification.id !== n.id)
        }),
      error: (e: HttpErrorResponse) => this.layout.sendNotification('error', 'Notifications', 'Unable to delete', e)
    })
  }

  goto(n: NotificationModel) {
    if (n.content.externalUrl) {
      window.open(n.content.externalUrl, '_blank', 'noopener')
    } else if (n.content.app === NOTIFICATION_APP.CALENDAR) {
      this.gotoCalendar(n)
    } else {
      const element = n.content.app === NOTIFICATION_APP.SYNC ? n.content.element.split('/').at(-1) : n.content.element
      this.router.navigate([SPACES_PATH.SPACES, ...n.content.url.split('/')], { queryParams: { select: element } }).catch(console.error)
    }
  }

  // All-day events are civil days stored in UTC; the others are shown in local time, as the calendar does
  formatEventDate({ startAt, allDay }: NonNullable<NotificationModel['eventDate']>): string {
    const options: Intl.DateTimeFormatOptions = allDay ? { dateStyle: 'medium', timeZone: 'UTC' } : { dateStyle: 'medium', timeStyle: 'short' }
    return new Intl.DateTimeFormat(resolveIntlLocale(this.locale.language), options).format(startAt)
  }

  /* The url is `calendar?calendarId=&eventId=&date=`, every parameter being optional */
  private gotoCalendar(n: NotificationModel) {
    const search = new URLSearchParams(n.content.url.split('?')[1])
    const queryParams = Object.fromEntries(search)
    this.router.navigate([CALENDAR_PATH.BASE], { queryParams }).catch(console.error)
    if (!n.wasRead) {
      n.wasRead = true
      this.store.notifications.update((notifications) => [...notifications])
      this.wasRead(n)
    }
  }

  private observeUnreadNotifications() {
    // Only watch the unread notifications
    if (!this.observer) return
    this.notificationsHtml().forEach((notificationElement, index) => {
      const notification: NotificationModel = this.store.notifications()[index]
      if (notification && !notification.wasRead) {
        this.observer.observe(notificationElement.nativeElement)
      }
    })
  }

  private wasRead(notification: NotificationModel) {
    this.notificationsService.wasReadNotification(notification.id).subscribe({
      next: () => {
        this.store.notifications.update((notifications: NotificationModel[]) => {
          const updatedNotifications = [...notifications]
          const item = updatedNotifications.find(({ id }) => id === notification.id)
          if (item) {
            item.soonRead = false
            item.wasRead = true
          }
          return updatedNotifications
        })
      },
      error: (e: HttpErrorResponse) => this.layout.sendNotification('error', 'Notifications', 'Mark as read', e)
    })
  }
}
