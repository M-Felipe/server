import type { MEMBER_TYPE } from '../../users/constants/member.js'
import type { CalendarConflictPolicy, CalendarRole, CalendarScope, CalendarSourceKey } from '../constants/calendar.js'
import type { Calendar } from '../schemas/calendar.interface.js'
import type { CalendarPreferenceFields } from './calendar-preference-props.interface.js'

export type CalendarProps = Pick<
  Calendar,
  'id' | 'name' | 'description' | 'color' | 'timezone' | 'spaceId' | 'conflictPolicy' | 'enabled' | 'disabledAt' | 'createdAt' | 'modifiedAt'
>

/* A member is either a user (including a guest) or a group. */
export type CalendarMemberTarget = { userId: number; groupId?: never } | { groupId: number; userId?: never }

export type CalendarMemberInput = CalendarMemberTarget & { role: CalendarRole }

export interface CalendarMemberProps {
  userId: number | null
  groupId: number | null
  type: MEMBER_TYPE
  name: string
  // null for a group
  login: string | null
  role: CalendarRole
  createdAt: Date
}

/* A calendar as seen by one user: the personal one or a collaborative one they are a member of. */
export interface CalendarSourceProps extends CalendarPreferenceFields {
  id: CalendarSourceKey
  calendarId: number
  scope: CalendarScope
  name: string
  color: string
  // false only for an administrator: the disabled calendars are hidden from the other members
  enabled: boolean
  role: CalendarRole
  roleLabel: string
  canCreate: boolean
  canEdit: boolean
  canDelete: boolean
  isManager: boolean
  conflictPolicy: CalendarConflictPolicy
  linkedSpaceId: number | null
  memberCount: number
}

/* A calendar with its members. `role` is null when an administrator reads a calendar they are not a member of. */
export type CalendarDetails = CalendarProps & {
  role: CalendarRole | null
  roleLabel: string | null
  isManager: boolean
  memberCount: number
  members: CalendarMemberProps[]
}

/* Collaborative calendar of a user, with their effective role (direct and group memberships). */
export type CalendarUserSource = Pick<Calendar, 'id' | 'name' | 'description' | 'color' | 'timezone' | 'spaceId' | 'conflictPolicy' | 'enabled'> & {
  role: CalendarRole
  memberCount: number
}
