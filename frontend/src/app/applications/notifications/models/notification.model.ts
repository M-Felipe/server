import type { LucideIcon } from '@lucide/angular'
import { NOTIFICATION_APP } from '@sync-in-server/backend/src/applications/notifications/constants/notifications'
import type {
  NotificationContent,
  NotificationContentFor,
  NotificationFromUser
} from '@sync-in-server/backend/src/applications/notifications/interfaces/notification-properties.interface'
import type { Owner } from '@sync-in-server/backend/src/applications/users/interfaces/owner.interface'
import { CALENDAR_ROLE_LABEL_KEYS } from '../../calendar/calendar.constants'
import { userAvatarUrl } from '../../users/user.functions'
import { NOTIFICATION_ICON } from '../notifications.constants'

export class NotificationModel implements NotificationFromUser {
  id: number
  fromUser: Owner & { avatarUrl: string }
  content: NotificationContent
  wasRead: boolean
  createdAt: Date

  // extra properties
  soonRead = false
  appIcon: LucideIcon
  mainElement: string
  // calendar notifications only: role granted to the user, date of the event
  roleKey?: string
  eventDate?: { startAt: Date; allDay: boolean }

  constructor(props: NotificationFromUser) {
    Object.assign(this, props)
    if (!this.fromUser) {
      this.fromUser = { id: -1, login: null, email: null, fullName: 'Info', avatarUrl: null }
    } else {
      this.fromUser.avatarUrl = userAvatarUrl(this.fromUser.login)
    }
    this.appIcon = NOTIFICATION_ICON[this.content.app]
    this.setMainElement()
  }

  private setMainElement() {
    // The url of a calendar is a deep link with a query string, not a path to display
    if (this.content.app === NOTIFICATION_APP.CALENDAR) {
      this.setCalendarDetails(this.content as NotificationContentFor<NOTIFICATION_APP.CALENDAR>)
      return
    }
    if (
      this.content.app === NOTIFICATION_APP.COMMENTS ||
      this.content.app === NOTIFICATION_APP.SHARES ||
      this.content.app === NOTIFICATION_APP.UPDATE_AVAILABLE ||
      this.content.app === NOTIFICATION_APP.SYNC
    ) {
      return
    }
    if (this.content?.url) {
      const urlFragments = this.content.url.split('/')
      if (urlFragments.length > 1) {
        this.mainElement = urlFragments[urlFragments.length - 1]
      }
    }
  }

  private setCalendarDetails({ calendarName, eventTitle, role, startAt, allDay }: NotificationContentFor<NOTIFICATION_APP.CALENDAR>) {
    // `element` already is the name of the calendar, unless the notification is about one of its events
    if (eventTitle !== undefined) this.mainElement = calendarName
    if (role !== undefined) this.roleKey = CALENDAR_ROLE_LABEL_KEYS[role]
    if (startAt) this.eventDate = { startAt: new Date(startAt), allDay: !!allDay }
  }
}
