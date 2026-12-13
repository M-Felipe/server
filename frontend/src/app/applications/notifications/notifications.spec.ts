import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Router } from '@angular/router'
import { NOTIFICATION_APP } from '@sync-in-server/backend/src/applications/notifications/constants/notifications'
import type { NotificationContent } from '@sync-in-server/backend/src/applications/notifications/interfaces/notification-properties.interface'
import { provideL10nTranslation } from 'angular-l10n'
import { of, Subject } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpClient } from '@angular/common/http'
import { LayoutService } from '../../layout/layout.service'
import { StoreService } from '../../store/store.service'
import { CALENDAR_ICON } from '../calendar/calendar.constants'
import { NotificationsComponent } from './components/sidebar/notifications.component'
import { NotificationModel } from './models/notification.model'
import { NotificationsService } from './notifications.service'

const makeNotification = (content: Partial<NotificationContent> & Record<string, unknown>, id = 1) =>
  new NotificationModel({
    id,
    fromUser: null,
    wasRead: false,
    createdAt: new Date(),
    content: { app: NOTIFICATION_APP.CALENDAR, event: 'An event has been updated', element: 'Retro', url: 'calendar', ...content }
  } as ConstructorParameters<typeof NotificationModel>[0])

const eventNotification = () =>
  makeNotification({
    url: 'calendar?calendarId=3&eventId=12&date=2026-05-20',
    calendarId: 3,
    calendarName: 'Team',
    eventId: 12,
    eventTitle: 'Retro',
    startAt: '2026-05-20T12:00:00.000Z',
    allDay: false
  })

describe('calendar notification model', () => {
  it('should use the calendar icon and name the calendar of an event, never a piece of the url', () => {
    const n = eventNotification()
    expect(n.appIcon).toBe(CALENDAR_ICON)
    expect(n.mainElement).toBe('Team')
    expect(n.eventDate).toEqual({ startAt: new Date('2026-05-20T12:00:00.000Z'), allDay: false })
  })

  it('should describe the role of a membership', () => {
    const n = makeNotification({ element: 'Team', url: 'calendar?calendarId=3', calendarName: 'Team', role: 1 })
    expect(n.roleKey).toBe('calendar_role_viewer')
    expect(n.mainElement).toBeUndefined()
    expect(n.eventDate).toBeUndefined()
  })
})

describe('NotificationsComponent', () => {
  const router = { navigate: vi.fn(() => Promise.resolve(true)) }
  const notificationsService = { wasReadNotification: vi.fn(() => of(undefined)) }
  const store = { notifications: signal<NotificationModel[]>([]), unreadNotifications: signal([]) }

  const setup = () => {
    TestBed.configureTestingModule({
      providers: [
        provideL10nTranslation({
          format: 'language',
          providers: [],
          cache: false,
          keySeparator: '|',
          defaultLocale: { language: 'en' },
          schema: [{ locale: { language: 'en' } }]
        }),
        { provide: Router, useValue: router },
        { provide: StoreService, useValue: store },
        { provide: LayoutService, useValue: { sendNotification: vi.fn(), resizeEvent: new Subject() } },
        { provide: NotificationsService, useValue: notificationsService }
      ]
    })
    return TestBed.createComponent(NotificationsComponent).componentInstance
  }

  beforeEach(() => vi.clearAllMocks())

  it('should open the calendar with the parameters of the link and mark the notification as read', () => {
    const n = eventNotification()
    store.notifications.set([n])
    setup().goto(n)
    expect(router.navigate).toHaveBeenCalledTimes(1)
    expect(router.navigate).toHaveBeenCalledWith(['calendar'], { queryParams: { calendarId: '3', eventId: '12', date: '2026-05-20' } })
    expect(notificationsService.wasReadNotification).toHaveBeenCalledWith(1)
    expect(n.wasRead).toBe(true)
  })

  it('should open the calendar alone when the access was removed, without marking twice', () => {
    const n = makeNotification({ element: 'Team' })
    n.wasRead = true
    setup().goto(n)
    expect(router.navigate).toHaveBeenCalledWith(['calendar'], { queryParams: {} })
    expect(notificationsService.wasReadNotification).not.toHaveBeenCalled()
  })

  it('should still open the other notifications in the spaces', () => {
    setup().goto(makeNotification({ app: NOTIFICATION_APP.SPACES, element: 'Docs', url: 'files/docs' }))
    expect(router.navigate).toHaveBeenCalledWith(['spaces', 'files', 'docs'], { queryParams: { select: 'Docs' } })
  })
})

describe('NotificationsService toast of the last notification', () => {
  const layout = {
    sendNotification: vi.fn(),
    translateString: (value: string) => value,
    usesSystemNotifications: vi.fn(() => false),
    showRSideBarTab: vi.fn()
  }

  const check = (element: string) => {
    const content = { app: NOTIFICATION_APP.CALENDAR, event: 'An event has been updated', element, url: 'calendar' }
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: { get: () => of([{ id: 1, content, wasRead: false }]) } },
        { provide: StoreService, useValue: { notifications: signal([]) } },
        { provide: LayoutService, useValue: layout }
      ]
    })
    TestBed.inject(NotificationsService).checkUnreadNotifications(true)
    return layout.sendNotification.mock.calls[0][2]
  }

  beforeEach(() => vi.clearAllMocks())

  it('should escape the element where the toast renders HTML', () => {
    expect(check('<img src=x onerror=alert(1)> & "co"')).toBe(
      'An event has been updated: <b>&lt;img src=x onerror=alert(1)&gt; &amp; &quot;co&quot;</b>'
    )
  })

  it('should send plain text to a system notification', () => {
    layout.usesSystemNotifications.mockReturnValueOnce(true)
    expect(check('R&D <b>')).toBe('An event has been updated: R&D <b>')
  })
})
