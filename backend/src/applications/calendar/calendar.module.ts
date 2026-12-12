import { Module } from '@nestjs/common'
import { CalendarController } from './calendar.controller.js'
import { CalendarManager } from './services/calendar-manager.service.js'
import { CalendarQueries } from './services/calendar-queries.service.js'

@Module({
  controllers: [CalendarController],
  providers: [CalendarManager, CalendarQueries]
})
export class CalendarModule {}
