import { CalendarScheduler } from './calendar-scheduler.service.js'

describe(CalendarScheduler.name, () => {
  const manager = { deleteExpiredCalendars: vi.fn() }
  const scheduler = new CalendarScheduler(manager as any)

  beforeEach(() => vi.resetAllMocks())

  it('should run every day at 02:30', () => {
    expect(Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', CalendarScheduler.prototype.deleteExpiredCalendars)).toMatchObject({
      cronTime: '0 30 2 * * *'
    })
  })

  it('should delete the expired calendars', async () => {
    await scheduler.deleteExpiredCalendars()
    expect(manager.deleteExpiredCalendars).toHaveBeenCalledTimes(1)
  })

  it('should not propagate a failure', async () => {
    manager.deleteExpiredCalendars.mockRejectedValue(new Error('database down'))
    await expect(scheduler.deleteExpiredCalendars()).resolves.toBeUndefined()
  })
})
