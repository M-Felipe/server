import { Injectable, Logger } from '@nestjs/common'
import { toErrorMessage } from '../../../common/errors.js'
import { NOTIFICATION_APP, NOTIFICATION_APP_EVENT } from '../../notifications/constants/notifications.js'
import type { CalendarNotificationProps, NotificationContentFor } from '../../notifications/interfaces/notification-properties.interface.js'
import { calendarPath } from '../../notifications/mails/urls.js'
import { NotificationsManager } from '../../notifications/services/notifications-manager.service.js'
import type { UserModel } from '../../users/models/user.model.js'
import { CALENDAR_ROLE } from '../constants/calendar.js'
import type { CalendarEventSource } from '../interfaces/calendar-event-props.interface.js'
import type { CalendarEvent } from '../schemas/calendar-event.interface.js'
import { toWallClock } from '../utils/dates.js'
import { type CalendarRecipient, diffRecipients } from '../utils/members.js'
import { CalendarMembersQueries } from './calendar-members-queries.service.js'

export type CalendarEventNotification = 'calendar_event_created' | 'calendar_event_updated' | 'calendar_event_deleted'

interface NotifiedCalendar {
  id: number
  name: string
}

/*
  Notifications of the collaborative calendars. The actor is never notified.
  The recipients follow the access rule of the calendar: direct members and direct members of the member groups,
  and only those who still have the calendar permission.
  These methods are called once the change is written: they log their errors instead of failing the request.
*/
@Injectable()
export class CalendarNotifications {
  private readonly logger = new Logger(CalendarNotifications.name)

  constructor(
    private readonly membersQueries: CalendarMembersQueries,
    private readonly notificationsManager: NotificationsManager
  ) {}

  /* To be read before a change of the members: it cannot be rebuilt afterwards. */
  recipients(calendarId: number): Promise<CalendarRecipient[]> {
    return this.membersQueries.findRecipients(calendarId)
  }

  /* Tells the users who gained, lost or changed their access. `before` is empty for a new calendar. */
  async membersChanged(actor: UserModel, calendar: NotifiedCalendar, before: CalendarRecipient[]): Promise<void> {
    await this.safely(this.membersChanged.name, async () => {
      const { added, removed, updated } = diffRecipients(before, await this.recipients(calendar.id))
      const link = calendarPath({ calendarId: calendar.id })
      for (const [event, members] of [
        [NOTIFICATION_APP_EVENT.CALENDAR.calendar_member_added, added],
        [NOTIFICATION_APP_EVENT.CALENDAR.calendar_member_role_updated, updated]
      ] as const) {
        // one notification content per role
        for (const role of new Set(members.map((member) => member.role))) {
          const userIds = members.filter((member) => member.role === role).map((member) => member.userId)
          await this.send(actor, userIds, this.content(calendar, event, link, { role }))
        }
      }
      // The calendar is no longer readable by the removed members: no link to it.
      await this.send(
        actor,
        removed.map((member) => member.userId),
        this.content(calendar, NOTIFICATION_APP_EVENT.CALENDAR.calendar_member_removed, calendarPath())
      )
    })
  }

  /* `recipients` are the members of the calendar, read while it still had them. */
  async calendarDeleted(actor: UserModel, calendar: NotifiedCalendar, recipients: CalendarRecipient[]): Promise<void> {
    await this.safely(this.calendarDeleted.name, () =>
      this.send(
        actor,
        recipients.map((member) => member.userId),
        this.content(calendar, NOTIFICATION_APP_EVENT.CALENDAR.calendar_deleted, calendarPath())
      )
    )
  }

  /*
    `notifyMembers` true: every member who can read the events. false: nobody.
    Not set: only the members who enabled `notifyOnEvents` on this calendar.
    Free/busy members never get the content of an event, so they are never notified of one.
  */
  async eventChanged(
    actor: UserModel,
    type: CalendarEventNotification,
    source: CalendarEventSource,
    event: CalendarEvent,
    notifyMembers?: boolean
  ): Promise<void> {
    const { calendarId } = source
    // The personal calendar has no members.
    if (calendarId === null || notifyMembers === false) return
    await this.safely(this.eventChanged.name, async () => {
      const userIds = (await this.recipients(calendarId))
        .filter((member) => member.role !== CALENDAR_ROLE.FREE_BUSY && (notifyMembers || member.notifyOnEvents))
        .map((member) => member.userId)
      const timezone = source.timezone ?? undefined
      // All-day dates are civil days, already stored in UTC.
      const day = event.allDay || !timezone ? event.startAt : toWallClock(event.startAt, timezone)
      const link = calendarPath({
        calendarId,
        eventId: type === 'calendar_event_deleted' ? undefined : event.id,
        date: day.toISOString().slice(0, 10)
      })
      await this.send(
        actor,
        userIds,
        this.content({ id: calendarId, name: source.name }, NOTIFICATION_APP_EVENT.CALENDAR[type], link, {
          element: event.title,
          eventId: event.id,
          eventTitle: event.title,
          startAt: event.startAt.toISOString(),
          allDay: event.allDay,
          timezone
        })
      )
    })
  }

  private content(
    calendar: NotifiedCalendar,
    event: string,
    url: string,
    props: Partial<CalendarNotificationProps> & { element?: string } = {}
  ): NotificationContentFor<NOTIFICATION_APP.CALENDAR> {
    return {
      app: NOTIFICATION_APP.CALENDAR,
      event,
      element: calendar.name,
      url,
      calendarId: calendar.id,
      calendarName: calendar.name,
      ...props
    }
  }

  private async send(actor: UserModel, userIds: number[], content: NotificationContentFor<NOTIFICATION_APP.CALENDAR>): Promise<void> {
    const toUserIds = userIds.filter((id) => id !== actor.id)
    if (!toUserIds.length) return
    // Explicit fields: the content is stored and sent to the recipients, never the whole user.
    const { id, login, fullName } = actor
    await this.notificationsManager.create(toUserIds, { ...content, actor: { id, login, fullName } }, { author: actor })
  }

  private async safely(tag: string, notify: () => Promise<void>): Promise<void> {
    try {
      await notify()
    } catch (e) {
      this.logger.error({ tag, msg: toErrorMessage(e) })
    }
  }
}
