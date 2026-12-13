import { CALENDAR_ROLE } from '../../calendar/constants/calendar.js'
import { NOTIFICATION_APP, NOTIFICATION_APP_EVENT } from '../constants/notifications.js'
import { translations } from '../i18n/index.js'
import { calendarMail } from './models.js'
import { calendarPath, urlFromCalendar } from './urls.js'

describe(calendarMail.name, () => {
  const publicUrl = 'https://sync-in.example'
  const author = { fullName: 'John <Doe>', avatarBase64: '' } as any
  const notification = {
    app: NOTIFICATION_APP.CALENDAR,
    event: NOTIFICATION_APP_EVENT.CALENDAR.calendar_event_updated,
    element: 'review <script>alert(1)</script>',
    url: calendarPath({ calendarId: 5, eventId: 10, date: '2027-03-10' }),
    calendarId: 5,
    calendarName: 'R&D <b>',
    eventId: 10,
    startAt: '2027-03-10T12:00:00.000Z',
    allDay: false,
    timezone: 'America/Sao_Paulo'
  }

  it('should build the deep link of the calendar', () => {
    expect(urlFromCalendar(publicUrl, { calendarId: 5, eventId: 10, date: '2027-03-10' })).toBe(
      'https://sync-in.example/#/calendar?calendarId=5&eventId=10&date=2027-03-10'
    )
    expect(urlFromCalendar(publicUrl, {})).toBe('https://sync-in.example/#/calendar')
  })

  it('should escape the title, the calendar and the actor, and date the event in the calendar timezone', () => {
    const [title, html] = calendarMail('en', notification, { publicUrl, author })
    expect(title).toBe('Calendar: Review <script>alert(1)</script>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('Review &lt;script&gt;')
    expect(html).toContain('R&amp;D &lt;b&gt;')
    expect(html).toContain('John &lt;Doe&gt;')
    expect(html).toContain('09:00')
    expect(html).toContain('href="https://sync-in.example/#/calendar?calendarId=5&amp;eventId=10&amp;date=2027-03-10"')
  })

  it('should give the translated role, without link when the public URL is unknown', () => {
    const member = {
      app: NOTIFICATION_APP.CALENDAR,
      event: NOTIFICATION_APP_EVENT.CALENDAR.calendar_member_added,
      element: 'Team',
      url: calendarPath({ calendarId: 5 }),
      calendarId: 5,
      calendarName: 'Team',
      role: CALENDAR_ROLE.VIEWER
    }
    const [title, html] = calendarMail('pt-BR', member, { author })
    expect(title).toBe('Agenda: Team')
    expect(html).toContain('Agora você tem acesso à agenda')
    expect(html).toContain('Leitor')
    expect(html).not.toContain('href=')
  })

  it('should translate every calendar event in every language', () => {
    for (const [language, translation] of translations) {
      for (const event of Object.values(NOTIFICATION_APP_EVENT.CALENDAR)) {
        expect(translation, `${language}: ${event}`).toHaveProperty([event])
      }
    }
  })
})
