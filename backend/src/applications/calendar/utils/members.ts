import type { CalendarMemberInput } from '../interfaces/calendar-props.interface.js'
import type { CalendarMember } from '../schemas/calendar.interface.js'

export type StoredCalendarMember = Pick<CalendarMember, 'id' | 'userId' | 'groupId' | 'role'>

export interface CalendarMembersDiff {
  add: CalendarMemberInput[]
  update: (CalendarMemberInput & { id: number })[]
  remove: StoredCalendarMember[]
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
