import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common'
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
  type DeleteCalendarEventQueryDto,
  deleteCalendarEventQuerySchema,
  type ListCalendarEventsDto,
  listCalendarEventsSchema,
  type UpdateCalendarEventDto,
  updateCalendarEventSchema
} from './dto/calendar-event.dto.js'
import { type UpdateCalendarPreferenceDto, updateCalendarPreferenceSchema } from './dto/calendar-preference.dto.js'
import type { CalendarConflicts, CalendarEventListItem, CalendarEventProps, CalendarSource } from './interfaces/calendar-event-props.interface.js'
import type { CalendarPreferenceProps } from './interfaces/calendar-preference-props.interface.js'
import { CalendarManager } from './services/calendar-manager.service.js'

@Controller(CALENDAR_ROUTE.BASE)
@UserHaveRole(USER_ROLE.GUEST)
@UserHavePermission(USER_PERMISSION.CALENDAR)
@UseGuards(UserRolesGuard, UserPermissionsGuard)
export class CalendarController {
  constructor(private readonly calendarManager: CalendarManager) {}

  @Get(CALENDAR_ROUTE.CALENDARS)
  calendars(@GetUser() user: UserModel): Promise<CalendarSource[]> {
    return this.calendarManager.calendars(user)
  }

  @Get(CALENDAR_ROUTE.PREFERENCES)
  preferences(@GetUser() user: UserModel): Promise<CalendarPreferenceProps[]> {
    return this.calendarManager.preferences(user)
  }

  @Put(CALENDAR_ROUTE.PREFERENCES)
  updatePreference(
    @GetUser() user: UserModel,
    @Body({ schema: updateCalendarPreferenceSchema }) preferenceDto: UpdateCalendarPreferenceDto
  ): Promise<CalendarPreferenceProps> {
    return this.calendarManager.updatePreference(user, preferenceDto)
  }

  @Get(CALENDAR_ROUTE.EVENTS)
  list(@GetUser() user: UserModel, @Query({ schema: listCalendarEventsSchema }) query: ListCalendarEventsDto): Promise<CalendarEventListItem[]> {
    return this.calendarManager.list(user, query.from, query.to, query.calendarIds)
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
  delete(
    @GetUser() user: UserModel,
    @Param('id', { schema: integerFromStringSchema }) id: number,
    @Query({ schema: deleteCalendarEventQuerySchema }) query: DeleteCalendarEventQueryDto
  ): Promise<void> {
    return this.calendarManager.delete(user, id, query.notifyMembers)
  }
}
