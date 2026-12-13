import { Module } from '@nestjs/common'
import { SpacesModule } from '../spaces/spaces.module.js'
import { CalendarCollaborativeController } from './calendar-collaborative.controller.js'
import { CalendarController } from './calendar.controller.js'
import { CalendarCollaborativeManager } from './services/calendar-collaborative-manager.service.js'
import { CalendarManager } from './services/calendar-manager.service.js'
import { CalendarMembersQueries } from './services/calendar-members-queries.service.js'
import { CalendarQueries } from './services/calendar-queries.service.js'
import { CalendarScheduler } from './services/calendar-scheduler.service.js'

@Module({
  imports: [SpacesModule],
  controllers: [CalendarController, CalendarCollaborativeController],
  providers: [CalendarManager, CalendarCollaborativeManager, CalendarQueries, CalendarMembersQueries, CalendarScheduler]
})
export class CalendarModule {}
