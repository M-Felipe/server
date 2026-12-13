import { NOTIFICATION_APP, NOTIFICATION_APP_EVENT } from '../../notifications/constants/notifications.js'
import type { UserModel } from '../../users/models/user.model.js'
import { CALENDAR_ROLE, type CalendarRole } from '../constants/calendar.js'
import type { CalendarEventSource } from '../interfaces/calendar-event-props.interface.js'
import type { CalendarRecipient } from '../utils/members.js'
import { CalendarNotifications } from './calendar-notifications.service.js'

describe(CalendarNotifications.name, () => {
  const actor = { id: 7, login: 'john', fullName: 'John Doe', password: 'hash' } as unknown as UserModel
  const calendar = { id: 5, name: 'Team' }
  const events = NOTIFICATION_APP_EVENT.CALENDAR
  const source: CalendarEventSource = {
    calendarId: 5,
    name: 'Team',
    color: '#1c68b0',
    role: CALENDAR_ROLE.EDITOR,
    enabled: true,
    timezone: 'Asia/Tokyo',
    conflictPolicy: 'warn'
  }
  const event = {
    id: 10,
    calendarId: 5,
    title: 'Review',
    startAt: new Date('2027-03-10T23:00:00.000Z'),
    endAt: new Date('2027-03-10T23:30:00.000Z'),
    allDay: false
  } as any

  const member = (userId: number, role: CalendarRole = CALENDAR_ROLE.VIEWER, notifyOnEvents = false): CalendarRecipient => ({
    userId,
    role,
    notifyOnEvents
  })
  const members = [
    member(actor.id, CALENDAR_ROLE.MANAGER, true),
    member(8, CALENDAR_ROLE.VIEWER, true),
    member(9, CALENDAR_ROLE.EDITOR, false),
    member(11, CALENDAR_ROLE.FREE_BUSY, true)
  ]

  const membersQueries = { findRecipients: vi.fn() }
  const notificationsManager = { create: vi.fn() }
  const service = new CalendarNotifications(membersQueries as any, notificationsManager as any)
  const logger = vi.spyOn((service as any).logger, 'error').mockImplementation(() => undefined as any)

  /* [recipients, stored content] of each notification sent */
  const sent = () => notificationsManager.create.mock.calls.map(([userIds, content]) => [userIds, content] as const)
  const recipients = () => sent().flatMap(([userIds]) => userIds)

  beforeEach(() => {
    vi.clearAllMocks()
    membersQueries.findRecipients.mockResolvedValue(members)
    notificationsManager.create.mockResolvedValue(undefined)
  })

  describe('membersChanged', () => {
    it('should tell the added, removed and updated members, with their new role, but never the actor', async () => {
      const before = [member(actor.id, CALENDAR_ROLE.VIEWER), member(8), member(9), member(12)]
      membersQueries.findRecipients.mockResolvedValue([
        member(actor.id, CALENDAR_ROLE.MANAGER),
        member(8),
        member(9, CALENDAR_ROLE.EDITOR),
        member(13, CALENDAR_ROLE.EDITOR),
        member(14, CALENDAR_ROLE.FREE_BUSY),
        member(15, CALENDAR_ROLE.EDITOR)
      ])
      await service.membersChanged(actor, calendar, before)

      expect(sent().map(([userIds, content]) => [userIds, content.event, content.role, content.url])).toEqual([
        [[13, 15], events.calendar_member_added, CALENDAR_ROLE.EDITOR, 'calendar?calendarId=5'],
        [[14], events.calendar_member_added, CALENDAR_ROLE.FREE_BUSY, 'calendar?calendarId=5'],
        [[9], events.calendar_member_role_updated, CALENDAR_ROLE.EDITOR, 'calendar?calendarId=5'],
        [[12], events.calendar_member_removed, undefined, 'calendar']
      ])
    })

    it('should store the calendar and the actor, without any private field', async () => {
      await service.membersChanged(actor, calendar, [member(9, CALENDAR_ROLE.EDITOR), member(11, CALENDAR_ROLE.FREE_BUSY)])

      expect(notificationsManager.create).toHaveBeenCalledWith(
        [8],
        {
          app: NOTIFICATION_APP.CALENDAR,
          event: events.calendar_member_added,
          element: 'Team',
          url: 'calendar?calendarId=5',
          calendarId: 5,
          calendarName: 'Team',
          role: CALENDAR_ROLE.VIEWER,
          actor: { id: 7, login: 'john', fullName: 'John Doe' }
        },
        { author: actor }
      )
    })

    it('should send nothing when no access changed', async () => {
      await service.membersChanged(actor, calendar, members)
      expect(notificationsManager.create).not.toHaveBeenCalled()
    })
  })

  describe('calendarDeleted', () => {
    it('should tell every member but the actor, free/busy ones included', async () => {
      await service.calendarDeleted(actor, calendar, members)
      expect(recipients()).toEqual([8, 9, 11])
      expect(sent()[0][1]).toMatchObject({ event: events.calendar_deleted, element: 'Team', url: 'calendar' })
    })
  })

  describe('eventChanged', () => {
    it.each([
      ['the members who enabled the preference', undefined, [8]],
      ['every member who can read the events', true, [8, 9]],
      ['nobody', false, []]
    ])('should notify %s when notifyMembers is %s', async (_who, notifyMembers, expected) => {
      await service.eventChanged(actor, 'calendar_event_created', source, event, notifyMembers)
      expect(recipients()).toEqual(expected)
    })

    it('should give the event with a link to its day in the timezone of the calendar', async () => {
      await service.eventChanged(actor, 'calendar_event_updated', source, event)
      expect(sent()[0][1]).toMatchObject({
        event: events.calendar_event_updated,
        element: 'Review',
        calendarName: 'Team',
        eventId: 10,
        eventTitle: 'Review',
        startAt: '2027-03-10T23:00:00.000Z',
        allDay: false,
        timezone: 'Asia/Tokyo',
        url: 'calendar?calendarId=5&eventId=10&date=2027-03-11'
      })
    })

    it('should keep the civil day of an all-day event and not link a deleted event', async () => {
      const zone = { ...source, timezone: 'America/Sao_Paulo' }
      await service.eventChanged(actor, 'calendar_event_deleted', zone, { ...event, allDay: true, startAt: new Date('2027-03-10T00:00:00Z') })
      expect(sent()[0][1]).toMatchObject({ event: events.calendar_event_deleted, url: 'calendar?calendarId=5&date=2027-03-10' })
    })

    it('should ignore the personal calendar', async () => {
      await service.eventChanged(actor, 'calendar_event_created', { ...source, calendarId: null }, event, true)
      expect(membersQueries.findRecipients).not.toHaveBeenCalled()
      expect(notificationsManager.create).not.toHaveBeenCalled()
    })

    it('should log an error instead of failing the request', async () => {
      membersQueries.findRecipients.mockRejectedValue(new Error('connection lost'))
      await expect(service.eventChanged(actor, 'calendar_event_created', source, event, true)).resolves.toBeUndefined()
      expect(logger).toHaveBeenCalledWith({ tag: 'eventChanged', msg: expect.stringContaining('connection lost') })
    })
  })
})
