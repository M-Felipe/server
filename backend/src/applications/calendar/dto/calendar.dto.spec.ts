import { CALENDAR_ROLE } from '../constants/calendar.js'
import { calendarIdSchema, createCalendarSchema, deleteCalendarQuerySchema, updateCalendarSchema } from './calendar.dto.js'

const manager = { userId: 1, role: CALENDAR_ROLE.MANAGER }
const valid = { name: 'Team', members: [manager] }

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) => result.error?.issues.map((i) => i.message) ?? []

describe('Calendar DTOs', () => {
  describe('createCalendarSchema', () => {
    it('should apply the defaults and trim the name', () => {
      expect(createCalendarSchema.parse({ ...valid, name: '  Team  ' })).toEqual({
        name: 'Team',
        color: '#1c68b0',
        timezone: 'UTC',
        conflictPolicy: 'warn',
        members: [manager]
      })
    })

    it('should accept every provided property and every kind of member', () => {
      const dto = {
        name: 'Team',
        description: 'Shared agenda',
        color: '#AABB00',
        timezone: 'America/Sao_Paulo',
        conflictPolicy: 'block',
        spaceId: 3,
        members: [
          manager,
          { userId: 2, role: CALENDAR_ROLE.FREE_BUSY },
          { userId: 3, role: CALENDAR_ROLE.VIEWER },
          // same number as a user: a group is another member
          { groupId: 1, role: CALENDAR_ROLE.EDITOR }
        ]
      }
      expect(createCalendarSchema.parse(dto)).toEqual(dto)
    })

    it.each([
      ['an empty name', { name: '   ' }],
      ['a too long name', { name: 'a'.repeat(256) }],
      ['a too long description', { description: 'a'.repeat(501) }],
      ['a short color', { color: '#fff' }],
      ['a named color', { color: 'red' }],
      ['an unknown timezone', { timezone: 'Mars/Olympus' }],
      ['a timezone offset', { timezone: '+02:00' }],
      ['an unknown conflict policy', { conflictPolicy: 'ignore' }],
      ['a null space', { spaceId: null }],
      ['a negative space', { spaceId: -1 }],
      ['a decimal space', { spaceId: 1.5 }],
      ['no members', { members: undefined }],
      ['an empty member list', { members: [] }]
    ])('should reject %s', (_label, override) => {
      expect(createCalendarSchema.safeParse({ ...valid, ...override }).success).toBe(false)
    })

    it.each([
      ['a member without target', [manager, { role: CALENDAR_ROLE.VIEWER }], 'invalid_member'],
      ['a member with two targets', [manager, { userId: 2, groupId: 2, role: CALENDAR_ROLE.VIEWER }], 'invalid_member'],
      ['a group as manager', [manager, { groupId: 2, role: CALENDAR_ROLE.MANAGER }], 'invalid_member'],
      ['a duplicated user', [manager, { userId: 1, role: CALENDAR_ROLE.VIEWER }], 'duplicate_member'],
      ['a duplicated group', [manager, { groupId: 2, role: CALENDAR_ROLE.VIEWER }, { groupId: 2, role: CALENDAR_ROLE.EDITOR }], 'duplicate_member'],
      ['no user manager', [{ userId: 1, role: CALENDAR_ROLE.EDITOR }], 'no_manager']
    ])('should reject %s', (_label, members, code) => {
      expect(messages(createCalendarSchema.safeParse({ ...valid, members }))).toContain(code)
    })

    it.each([4, -1, '3', undefined])('should reject the role %s', (role) => {
      expect(createCalendarSchema.safeParse({ ...valid, members: [manager, { userId: 2, role }] }).success).toBe(false)
    })
  })

  describe('updateCalendarSchema', () => {
    it('should not add default values to a partial update', () => {
      expect(updateCalendarSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' })
    })

    it('should accept the state, the unlink of the space and a cleared description', () => {
      const dto = { enabled: false, spaceId: null, description: null }
      expect(updateCalendarSchema.parse(dto)).toEqual(dto)
    })

    it('should apply the member rules to the new list', () => {
      expect(messages(updateCalendarSchema.safeParse({ members: [{ userId: 2, role: CALENDAR_ROLE.EDITOR }] }))).toContain('no_manager')
      expect(updateCalendarSchema.safeParse({ members: [] }).success).toBe(false)
    })

    it('should reject an empty body, unknown properties alone and invalid values', () => {
      expect(updateCalendarSchema.safeParse({}).success).toBe(false)
      expect(updateCalendarSchema.safeParse({ unknown: true }).success).toBe(false)
      expect(updateCalendarSchema.safeParse({ color: 'blue' }).success).toBe(false)
      expect(updateCalendarSchema.safeParse({ enabled: 'false' }).success).toBe(false)
    })
  })

  describe('parameters', () => {
    it('should only accept a positive integer as calendar id', () => {
      expect(calendarIdSchema.parse('12')).toBe(12)
      for (const value of ['0', '-1', '1.5', 'abc']) {
        expect(calendarIdSchema.safeParse(value).success).toBe(false)
      }
    })

    it('should parse deleteNow from the query string', () => {
      expect(deleteCalendarQuerySchema.parse({})).toEqual({})
      expect(deleteCalendarQuerySchema.parse({ deleteNow: 'true' })).toEqual({ deleteNow: true })
      expect(deleteCalendarQuerySchema.parse({ deleteNow: 'false' })).toEqual({ deleteNow: false })
      expect(deleteCalendarQuerySchema.safeParse({ deleteNow: '1' }).success).toBe(false)
    })
  })
})
