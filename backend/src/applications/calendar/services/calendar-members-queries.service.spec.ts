import { MySqlDialect } from 'drizzle-orm/mysql-core'
import { CALENDAR_ROLE } from '../constants/calendar.js'
import { CalendarMembersQueries } from './calendar-members-queries.service.js'

// The SQL itself (role inheritance, constraints, transactions) is covered against a database by the e2e suite.
describe(CalendarMembersQueries.name, () => {
  const makeQueries = (rows: unknown[]) => {
    const builder: Record<string, any> = {}
    for (const step of ['select', 'from', 'innerJoin', 'where']) {
      builder[step] = vi.fn().mockReturnValue(builder)
    }
    builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(rows).then(resolve, reject)
    return new CalendarMembersQueries(builder as any)
  }

  describe('deleteExpired', () => {
    it('should only delete the calendars still disabled and disabled before the date', async () => {
      const where = vi.fn().mockResolvedValue([{ affectedRows: 2 }])
      const queries = new CalendarMembersQueries({ delete: vi.fn().mockReturnValue({ where }) } as any)

      await expect(queries.deleteExpired(new Date('2026-03-01T02:30:00.000Z'))).resolves.toBe(2)

      const { sql, params } = new MySqlDialect().sqlToQuery(where.mock.calls[0][0])
      expect(sql).toBe('(`calendars`.`enabled` = ? and `calendars`.`disabledAt` < ?)')
      expect(params).toEqual([false, '2026-03-01 02:30:00.000'])
    })
  })

  describe('findMemberRole', () => {
    it('should keep the free/busy role (0) distinct from no membership', async () => {
      await expect(makeQueries([{ role: CALENDAR_ROLE.FREE_BUSY }]).findMemberRole(7, 1)).resolves.toBe(CALENDAR_ROLE.FREE_BUSY)
    })

    it('should return null when the aggregate matches no membership', async () => {
      await expect(makeQueries([{ role: null }]).findMemberRole(7, 1)).resolves.toBeNull()
    })
  })
})
