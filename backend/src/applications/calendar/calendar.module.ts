import { Module } from '@nestjs/common'
import { NotificationsModule } from '../notifications/notifications.module.js'
import { SpacesModule } from '../spaces/spaces.module.js'
import { CalendarCollaborativeController } from './calendar-collaborative.controller.js'
import { CalendarController } from './calendar.controller.js'
import { CalendarCollaborativeManager } from './services/calendar-collaborative-manager.service.js'
import { CalendarManager } from './services/calendar-manager.service.js'
import { CalendarMembersQueries } from './services/calendar-members-queries.service.js'
import { CalendarNotifications } from './services/calendar-notifications.service.js'
import { CalendarQueries } from './services/calendar-queries.service.js'
import { CalendarScheduler } from './services/calendar-scheduler.service.js'

@Module({
  imports: [SpacesModule, NotificationsModule],
  controllers: [CalendarController, CalendarCollaborativeController],
  providers: [CalendarManager, CalendarCollaborativeManager, CalendarNotifications, CalendarQueries, CalendarMembersQueries, CalendarScheduler]
})
export class CalendarModule {}
