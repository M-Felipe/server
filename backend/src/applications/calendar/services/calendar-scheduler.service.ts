import { Injectable, Logger } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { toErrorMessage } from '../../../common/errors.js'
import { CalendarCollaborativeManager } from './calendar-collaborative-manager.service.js'

/* The cron jobs only run in the scheduler process (see SchedulerModule). */
@Injectable()
export class CalendarScheduler {
  private readonly logger = new Logger(CalendarScheduler.name)

  constructor(private readonly calendarManager: CalendarCollaborativeManager) {}

  @Cron('0 30 2 * * *')
  async deleteExpiredCalendars() {
    /* Removes calendars that have been disabled for more than 30 days */
    this.logger.log({ tag: this.deleteExpiredCalendars.name, msg: `START` })
    try {
      await this.calendarManager.deleteExpiredCalendars()
    } catch (e) {
      this.logger.error({ tag: this.deleteExpiredCalendars.name, msg: toErrorMessage(e) })
    }
    this.logger.log({ tag: this.deleteExpiredCalendars.name, msg: `DONE` })
  }
}
