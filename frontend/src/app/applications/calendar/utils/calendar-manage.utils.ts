import type { HttpErrorResponse } from '@angular/common/http'
import { MEMBER_TYPE } from '@sync-in-server/backend/src/applications/users/constants/member'
import type { MemberModel } from '../../users/models/member.model'
import type { UserType } from '../../users/interfaces/user.interface'
import { CALENDAR_ERROR_LABEL_KEYS, CALENDAR_ROLE, CALENDAR_ROLE_ORDER, CALENDAR_TIMEZONE_DEFAULT } from '../calendar.constants'
import type {
  CalendarConflictPolicy,
  CalendarMemberDto,
  CalendarMemberPayload,
  CalendarRole,
  CreateCalendarPayload,
  UpdateCalendarPayload
} from '../interfaces/calendar.interface'

// A member as listed (and edited) by the management dialog
export interface CalendarMemberDraft {
  key: `user:${number}` | `group:${number}`
  userId: number | null
  groupId: number | null
  type: MEMBER_TYPE
  name: string
  login: string | null
  role: CalendarRole
}

export interface CalendarSettingsValue {
  name: string
  description: string
  color: string
  timezone: string
  conflictPolicy: CalendarConflictPolicy
  enabled: boolean
}

const isGroupType = (type: MEMBER_TYPE): boolean => type === MEMBER_TYPE.GROUP || type === MEMBER_TYPE.PGROUP

export const toMemberDraft = (member: CalendarMemberDto): CalendarMemberDraft => ({
  key: member.groupId === null ? `user:${member.userId}` : `group:${member.groupId}`,
  userId: member.userId,
  groupId: member.groupId,
  type: member.type,
  name: member.name,
  login: member.login,
  role: member.role
})

// A result of the users and groups search: added as a viewer, the role is then chosen in the list
export function searchResultToDraft(member: MemberModel): CalendarMemberDraft {
  const isGroup = isGroupType(member.type)
  return {
    key: isGroup ? `group:${member.id}` : `user:${member.id}`,
    userId: isGroup ? null : member.id,
    groupId: isGroup ? member.id : null,
    type: member.type,
    name: member.name,
    login: member.login ?? null,
    role: CALENDAR_ROLE.VIEWER
  }
}

// The creator of a calendar is its first manager
export const ownerToDraft = (user: UserType): CalendarMemberDraft => ({
  key: `user:${user.id}`,
  userId: user.id,
  groupId: null,
  type: MEMBER_TYPE.USER,
  name: user.fullName || user.login,
  login: user.login,
  role: CALENDAR_ROLE.MANAGER
})

// Only a user account can manage: never a group or a guest
export const rolesOf = (member: CalendarMemberDraft): readonly CalendarRole[] =>
  member.type === MEMBER_TYPE.USER ? CALENDAR_ROLE_ORDER : CALENDAR_ROLE_ORDER.filter((role) => role !== CALENDAR_ROLE.MANAGER)

export const hasManager = (members: readonly CalendarMemberDraft[]): boolean =>
  members.some((member) => member.userId !== null && member.role === CALENDAR_ROLE.MANAGER)

const toMemberPayload = ({ userId, groupId, role }: CalendarMemberDraft): CalendarMemberPayload =>
  userId === null ? { groupId, role } : { userId, role }

const membersSignature = (members: readonly CalendarMemberDraft[]): string =>
  members
    .map((member) => `${member.key}=${member.role}`)
    .sort()
    .join()

export const buildCreateCalendarPayload = (value: CalendarSettingsValue, members: readonly CalendarMemberDraft[]): CreateCalendarPayload => ({
  name: value.name.trim(),
  description: value.description.trim() || null,
  color: value.color,
  timezone: value.timezone,
  conflictPolicy: value.conflictPolicy,
  members: members.map(toMemberPayload)
})

/* Only what changed is sent, null when nothing did. The linked space is never sent: the API keeps it */
export function buildUpdateCalendarPayload(
  initial: CalendarSettingsValue,
  value: CalendarSettingsValue,
  initialMembers: readonly CalendarMemberDraft[],
  members: readonly CalendarMemberDraft[]
): UpdateCalendarPayload | null {
  const payload: UpdateCalendarPayload = {}
  if (value.name.trim() !== initial.name) payload.name = value.name.trim()
  if (value.description.trim() !== initial.description.trim()) payload.description = value.description.trim() || null
  if (value.color.toLowerCase() !== initial.color.toLowerCase()) payload.color = value.color
  if (value.timezone !== initial.timezone) payload.timezone = value.timezone
  if (value.conflictPolicy !== initial.conflictPolicy) payload.conflictPolicy = value.conflictPolicy
  if (value.enabled !== initial.enabled) payload.enabled = value.enabled
  if (membersSignature(members) !== membersSignature(initialMembers)) payload.members = members.map(toMemberPayload)
  return Object.keys(payload).length ? payload : null
}

/* `UTC` first, then the IANA zones known by the browser. `current` stays selectable even if the browser ignores it */
export function listTimeZones(current: string): string[] {
  const supported = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  return [...new Set([CALENDAR_TIMEZONE_DEFAULT, current, ...supported])]
}

/*
  Label of the error of a calendar request. The business errors send a `code`; the validation ones send
  `message: string[]` ending with the code; the guards only send the status.
*/
export function calendarErrorKey(error: HttpErrorResponse, fallback: string): string {
  const body = error?.error as { code?: string; message?: unknown } | null | undefined
  const messages = Array.isArray(body?.message) ? body.message.map(String) : []
  const known = Object.entries(CALENDAR_ERROR_LABEL_KEYS).find(([code]) => body?.code === code || messages.some((m) => m.endsWith(code)))
  if (known) return known[1]
  if (error?.status === 403) return CALENDAR_ERROR_LABEL_KEYS.forbidden
  if (error?.status === 404) return CALENDAR_ERROR_LABEL_KEYS.not_found
  return fallback
}
