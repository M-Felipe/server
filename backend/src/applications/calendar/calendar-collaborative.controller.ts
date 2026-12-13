import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, UseGuards } from '@nestjs/common'
import { USER_PERMISSION, USER_ROLE } from '../users/constants/user.js'
import { UserHavePermission } from '../users/decorators/permissions.decorator.js'
import { UserHaveRole } from '../users/decorators/roles.decorator.js'
import { GetUser } from '../users/decorators/user.decorator.js'
import { UserPermissionsGuard } from '../users/guards/permissions.guard.js'
import { UserRolesGuard } from '../users/guards/roles.guard.js'
import type { UserModel } from '../users/models/user.model.js'
import { CALENDAR_ROUTE } from './constants/routes.js'
import {
  calendarIdSchema,
  type CreateCalendarDto,
  createCalendarSchema,
  type DeleteCalendarQueryDto,
  deleteCalendarQuerySchema,
  type UpdateCalendarDto,
  updateCalendarSchema
} from './dto/calendar.dto.js'
import type { CalendarDetails, CalendarSourceProps } from './interfaces/calendar-props.interface.js'
import { CalendarCollaborativeManager } from './services/calendar-collaborative-manager.service.js'

/* The rights on a given calendar depend on the member role: they are checked by the manager. */
@Controller(CALENDAR_ROUTE.BASE)
@UserHaveRole(USER_ROLE.GUEST)
@UserHavePermission(USER_PERMISSION.CALENDAR)
@UseGuards(UserRolesGuard, UserPermissionsGuard)
export class CalendarCollaborativeController {
  constructor(private readonly calendarManager: CalendarCollaborativeManager) {}

  @Get(`${CALENDAR_ROUTE.CALENDARS}/${CALENDAR_ROUTE.COLLABORATIVE}`)
  listCollaborative(@GetUser() user: UserModel): Promise<CalendarSourceProps[]> {
    return this.calendarManager.listCollaborative(user)
  }

  @Post(CALENDAR_ROUTE.CALENDARS)
  @UserHaveRole(USER_ROLE.USER)
  @UserHavePermission(USER_PERMISSION.CALENDAR_ADMIN)
  create(@GetUser() user: UserModel, @Body({ schema: createCalendarSchema }) createDto: CreateCalendarDto): Promise<CalendarDetails> {
    return this.calendarManager.create(user, createDto)
  }

  @Get(`${CALENDAR_ROUTE.CALENDARS}/:id`)
  get(@GetUser() user: UserModel, @Param('id', { schema: calendarIdSchema }) id: number): Promise<CalendarDetails> {
    return this.calendarManager.get(user, id)
  }

  @Put(`${CALENDAR_ROUTE.CALENDARS}/:id`)
  update(
    @GetUser() user: UserModel,
    @Param('id', { schema: calendarIdSchema }) id: number,
    @Body({ schema: updateCalendarSchema }) updateDto: UpdateCalendarDto
  ): Promise<CalendarDetails | null> {
    return this.calendarManager.update(user, id, updateDto)
  }

  @Delete(`${CALENDAR_ROUTE.CALENDARS}/:id`)
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(
    @GetUser() user: UserModel,
    @Param('id', { schema: calendarIdSchema }) id: number,
    @Query({ schema: deleteCalendarQuerySchema }) query: DeleteCalendarQueryDto
  ): Promise<void> {
    return this.calendarManager.delete(user, id, query.deleteNow)
  }

  @Post(`${CALENDAR_ROUTE.CALENDARS}/:id/${CALENDAR_ROUTE.LEAVE}`)
  @HttpCode(HttpStatus.NO_CONTENT)
  leave(@GetUser() user: UserModel, @Param('id', { schema: calendarIdSchema }) id: number): Promise<void> {
    return this.calendarManager.leave(user, id)
  }
}
