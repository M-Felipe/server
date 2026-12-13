import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common'
import { integerFromStringSchema } from '../../configuration/config.schema.js'
import { USER_PERMISSION, USER_ROLE } from '../users/constants/user.js'
import { UserHavePermission } from '../users/decorators/permissions.decorator.js'
import { UserHaveRole } from '../users/decorators/roles.decorator.js'
import { GetUser } from '../users/decorators/user.decorator.js'
import { UserPermissionsGuard } from '../users/guards/permissions.guard.js'
import { UserRolesGuard } from '../users/guards/roles.guard.js'
import type { UserModel } from '../users/models/user.model.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import {
  type CalendarConflictsDto,
  calendarConflictsSchema,
  type CreateCalendarEventDto,
  createCalendarEventSchema,
  type ListCalendarEventsDto,
  listCalendarEventsSchema,
  type UpdateCalendarEventDto,
  updateCalendarEventSchema
} from './dto/calendar-event.dto.js'
import type { CalendarConflicts, CalendarEventProps, CalendarSource } from './interfaces/calendar-event-props.interface.js'
import { CalendarManager } from './services/calendar-manager.service.js'

@Controller(CALENDAR_ROUTE.BASE)
@UserHaveRole(USER_ROLE.GUEST)
@UserHavePermission(USER_PERMISSION.PERSONAL_SPACE)
@UseGuards(UserRolesGuard, UserPermissionsGuard)
export class CalendarController {
  constructor(private readonly calendarManager: CalendarManager) {}

  @Get(CALENDAR_ROUTE.CALENDARS)
  calendars(@GetUser() user: UserModel): CalendarSource[] {
    return this.calendarManager.calendars(user)
  }

  @Get(CALENDAR_ROUTE.EVENTS)
  list(@GetUser() user: UserModel, @Query({ schema: listCalendarEventsSchema }) query: ListCalendarEventsDto): Promise<CalendarEventProps[]> {
    return this.calendarManager.list(user, query.from, query.to)
  }

  @Get(`${CALENDAR_ROUTE.EVENTS}/:id`)
  get(@GetUser() user: UserModel, @Param('id', { schema: integerFromStringSchema }) id: number): Promise<CalendarEventProps> {
    return this.calendarManager.get(user, id)
  }

  @Post(CALENDAR_ROUTE.EVENTS)
  create(@GetUser() user: UserModel, @Body({ schema: createCalendarEventSchema }) createDto: CreateCalendarEventDto): Promise<CalendarEventProps> {
    return this.calendarManager.create(user, createDto)
  }

  @Post(`${CALENDAR_ROUTE.EVENTS}/${CALENDAR_ROUTE.CONFLICTS}`)
  @HttpCode(HttpStatus.OK)
  getConflicts(
    @GetUser() user: UserModel,
    @Body({ schema: calendarConflictsSchema }) conflictsDto: CalendarConflictsDto
  ): Promise<CalendarConflicts> {
    return this.calendarManager.getConflicts(user, conflictsDto)
  }

  @Patch(`${CALENDAR_ROUTE.EVENTS}/:id`)
  update(
    @GetUser() user: UserModel,
    @Param('id', { schema: integerFromStringSchema }) id: number,
    @Body({ schema: updateCalendarEventSchema }) updateDto: UpdateCalendarEventDto
  ): Promise<CalendarEventProps> {
    return this.calendarManager.update(user, id, updateDto)
  }

  @Delete(`${CALENDAR_ROUTE.EVENTS}/:id`)
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(@GetUser() user: UserModel, @Param('id', { schema: integerFromStringSchema }) id: number): Promise<void> {
    return this.calendarManager.delete(user, id)
  }
}
