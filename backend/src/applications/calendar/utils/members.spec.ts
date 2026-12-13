import { CALENDAR_ROLE } from '../constants/calendar.js'
import { diffCalendarMembers, type StoredCalendarMember } from './members.js'

describe(diffCalendarMembers.name, () => {
  const stored: StoredCalendarMember[] = [
    { id: 1, userId: 7, groupId: null, role: CALENDAR_ROLE.MANAGER },
    { id: 2, userId: 8, groupId: null, role: CALENDAR_ROLE.VIEWER },
    { id: 3, userId: null, groupId: 7, role: CALENDAR_ROLE.EDITOR }
  ]

  it('should change nothing when the wanted members are the stored ones', () => {
    const wanted = [
      { userId: 7, role: CALENDAR_ROLE.MANAGER },
      { userId: 8, role: CALENDAR_ROLE.VIEWER },
      { groupId: 7, role: CALENDAR_ROLE.EDITOR }
    ]
    expect(diffCalendarMembers(stored, wanted)).toEqual({ add: [], update: [], remove: [] })
  })

  it('should report additions, role changes (down to free/busy) and removals', () => {
    const wanted = [
      { userId: 7, role: CALENDAR_ROLE.MANAGER },
      { userId: 8, role: CALENDAR_ROLE.FREE_BUSY },
      { userId: 9, role: CALENDAR_ROLE.EDITOR }
    ]
    expect(diffCalendarMembers(stored, wanted)).toEqual({
      add: [{ userId: 9, role: CALENDAR_ROLE.EDITOR }],
      update: [{ id: 2, userId: 8, role: CALENDAR_ROLE.FREE_BUSY }],
      remove: [stored[2]]
    })
  })

  it('should not confuse a user and a group sharing the same id', () => {
    const diff = diffCalendarMembers(stored, [{ groupId: 8, role: CALENDAR_ROLE.VIEWER }])
    expect(diff.add).toEqual([{ groupId: 8, role: CALENDAR_ROLE.VIEWER }])
    expect(diff.remove.map((member) => member.id)).toEqual([1, 2, 3])
  })

  it('should add a member listed twice only once, with the last role', () => {
    const wanted = [
      { userId: 9, role: CALENDAR_ROLE.VIEWER },
      { userId: 9, role: CALENDAR_ROLE.EDITOR }
    ]
    expect(diffCalendarMembers([], wanted).add).toEqual([{ userId: 9, role: CALENDAR_ROLE.EDITOR }])
  })
})
