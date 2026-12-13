import { CALENDAR_ROLE } from '../constants/calendar.js'
import { diffCalendarMembers, diffRecipients, type StoredCalendarMember } from './members.js'

describe(diffRecipients.name, () => {
  const member = (userId: number, role: 0 | 1 | 2 | 3, notifyOnEvents = false) => ({ userId, role, notifyOnEvents })

  it('should compare the effective accesses, whatever gives them', () => {
    const before = [member(1, CALENDAR_ROLE.VIEWER), member(2, CALENDAR_ROLE.EDITOR), member(3, CALENDAR_ROLE.VIEWER)]
    const after = [member(2, CALENDAR_ROLE.FREE_BUSY), member(3, CALENDAR_ROLE.VIEWER, true), member(4, CALENDAR_ROLE.EDITOR)]
    expect(diffRecipients(before, after)).toEqual({ added: [after[2]], updated: [after[0]], removed: [before[0]] })
  })
})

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
