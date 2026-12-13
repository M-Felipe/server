import type { CalendarRole } from '../constants/calendar.js'
import type { CalendarMemberInput } from '../interfaces/calendar-props.interface.js'
import type { CalendarMember } from '../schemas/calendar.interface.js'

export type StoredCalendarMember = Pick<CalendarMember, 'id' | 'userId' | 'groupId' | 'role'>

export interface CalendarMembersDiff {
  add: CalendarMemberInput[]
  update: (CalendarMemberInput & { id: number })[]
  remove: StoredCalendarMember[]
}

/* A user with access to a calendar, with their effective role. */
export interface CalendarRecipient {
  userId: number
  role: CalendarRole
  notifyOnEvents: boolean
}

/* The users whose access differs between two states of a calendar; `updated` and `added` hold the new role. */
export function diffRecipients(
  before: CalendarRecipient[],
  after: CalendarRecipient[]
): { added: CalendarRecipient[]; updated: CalendarRecipient[]; removed: CalendarRecipient[] } {
  const previous = new Map(before.map((member) => [member.userId, member.role]))
  const current = new Set(after.map((member) => member.userId))
  return {
    added: after.filter((member) => !previous.has(member.userId)),
    updated: after.filter((member) => previous.has(member.userId) && previous.get(member.userId) !== member.role),
    removed: before.filter((member) => !current.has(member.userId))
  }
}

const memberKey = (member: { userId?: number | null; groupId?: number | null }): string =>
  member.userId != null ? `user:${member.userId}` : `group:${member.groupId}`

/* Changes needed to turn the stored members into the wanted ones: unchanged members are left out. */
export function diffCalendarMembers(current: StoredCalendarMember[], wanted: CalendarMemberInput[]): CalendarMembersDiff {
  const stored = new Map(current.map((member) => [memberKey(member), member]))
  const diff: CalendarMembersDiff = { add: [], update: [], remove: [] }
  for (const member of new Map(wanted.map((m) => [memberKey(m), m])).values()) {
    const key = memberKey(member)
    const existing = stored.get(key)
    if (!existing) {
      diff.add.push(member)
    } else if (existing.role !== member.role) {
      diff.update.push({ ...member, id: existing.id })
    }
    stored.delete(key)
  }
  diff.remove = [...stored.values()]
  return diff
}
