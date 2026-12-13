import { z } from 'zod'
import { booleanFromStringSchema, positiveIntegerFromStringSchema } from '../../../configuration/config.schema.js'
import {
  CALENDAR_COLOR_DEFAULT,
  CALENDAR_CONFLICT_POLICY,
  CALENDAR_DESCRIPTION_MAX_LENGTH,
  CALENDAR_NAME_MAX_LENGTH,
  CALENDAR_ROLE,
  CALENDAR_TIMEZONE_DEFAULT,
  CALENDAR_TIMEZONE_MAX_LENGTH
} from '../constants/calendar.js'
import { CALENDAR_ERROR } from '../constants/errors.js'
import type { CalendarMemberInput } from '../interfaces/calendar-props.interface.js'
import { isIanaTimezone } from '../utils/dates.js'

const idSchema = z.number().int().positive()

/* A member is either a user (guests included) or a group. Whether it can be added, and whether a user can be
   a manager, depend on the database: these rules are checked by the manager. */
const calendarMemberSchema = z
  .object({
    userId: idSchema.optional(),
    groupId: idSchema.optional(),
    role: z.enum(CALENDAR_ROLE)
  })
  .refine((member) => (member.userId === undefined) !== (member.groupId === undefined), { message: CALENDAR_ERROR.INVALID_MEMBER })
  .refine((member) => member.groupId === undefined || member.role !== CALENDAR_ROLE.MANAGER, {
    message: CALENDAR_ERROR.INVALID_MEMBER,
    path: ['role']
  })
  .transform(({ userId, groupId, role }): CalendarMemberInput => (userId !== undefined ? { userId, role } : { groupId: groupId!, role }))

/* The complete list of members: it replaces the stored one. */
const calendarMembersSchema = z
  .array(calendarMemberSchema)
  .min(1)
  .refine((members) => new Set(members.map((m) => (m.userId !== undefined ? `user:${m.userId}` : `group:${m.groupId}`))).size === members.length, {
    message: CALENDAR_ERROR.DUPLICATE_MEMBER
  })
  .refine((members) => members.some((m) => m.userId !== undefined && m.role === CALENDAR_ROLE.MANAGER), {
    message: CALENDAR_ERROR.NO_MANAGER
  })

const nameSchema = z.string().trim().min(1).max(CALENDAR_NAME_MAX_LENGTH)
const descriptionSchema = z.string().max(CALENDAR_DESCRIPTION_MAX_LENGTH).nullish()
export const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected a #RRGGBB color')
const timezoneSchema = z.string().max(CALENDAR_TIMEZONE_MAX_LENGTH).refine(isIanaTimezone, { message: 'Invalid IANA timezone' })
const conflictPolicySchema = z.enum(CALENDAR_CONFLICT_POLICY)

export const createCalendarSchema = z.object({
  name: nameSchema,
  description: descriptionSchema,
  color: colorSchema.default(CALENDAR_COLOR_DEFAULT),
  timezone: timezoneSchema.default(CALENDAR_TIMEZONE_DEFAULT),
  conflictPolicy: conflictPolicySchema.default(CALENDAR_CONFLICT_POLICY.WARN),
  spaceId: idSchema.optional(),
  members: calendarMembersSchema
})

export type CreateCalendarDto = z.infer<typeof createCalendarSchema>

// No default here: an omitted field keeps its stored value.
export const updateCalendarSchema = z
  .object({
    name: nameSchema.optional(),
    description: descriptionSchema,
    color: colorSchema.optional(),
    timezone: timezoneSchema.optional(),
    conflictPolicy: conflictPolicySchema.optional(),
    // null removes the link with the space
    spaceId: idSchema.nullish(),
    enabled: z.boolean().optional(),
    members: calendarMembersSchema.optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field must be provided' })

export type UpdateCalendarDto = z.infer<typeof updateCalendarSchema>

export const calendarIdSchema = positiveIntegerFromStringSchema

export const deleteCalendarQuerySchema = z.object({
  // Administrators only: permanent deletion instead of disabling the calendar.
  deleteNow: booleanFromStringSchema.optional()
})

export type DeleteCalendarQueryDto = z.infer<typeof deleteCalendarQuerySchema>
