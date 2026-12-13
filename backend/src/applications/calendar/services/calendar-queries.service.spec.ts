import type { SQL } from 'drizzle-orm'
import { MySqlDialect } from 'drizzle-orm/mysql-core'
import { CALENDAR_MAX_CONFLICT_RESULTS, CALENDAR_MAX_LIST_RESULTS } from '../constants/calendar.js'
import { CalendarQueries } from './calendar-queries.service.js'

describe(CalendarQueries.name, () => {
  // Chainable stand-in for the drizzle query builder: every step returns the builder, awaiting it resolves `result`.
  const makeBuilder = (result: unknown) => {
    const builder: Record<string, any> = {}
    for (const step of ['select', 'from', 'where', 'orderBy', 'limit', 'update', 'set', 'delete']) {
      builder[step] = vi.fn().mockReturnValue(builder)
    }
    builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject)
    return builder
  }

  describe('listPersonal', () => {
    it('should cap the number of returned events', async () => {
      const db = makeBuilder([])
      const queries = new CalendarQueries(db as any)

      await queries.listPersonal(7, new Date('2026-03-01T00:00:00Z'), new Date('2026-04-01T00:00:00Z'))

      expect(CALENDAR_MAX_LIST_RESULTS).toBe(5000)
      expect(db.limit).toHaveBeenCalledTimes(1)
      expect(db.limit).toHaveBeenCalledWith(CALENDAR_MAX_LIST_RESULTS)
    })
  })

  describe('findPersonalConflicts', () => {
    const from = new Date('2026-03-10T09:00:00Z')
    const to = new Date('2026-03-10T10:00:00Z')

    // Renders the drizzle condition to check the real SQL; the behaviour against a database is covered by the e2e suite.
    const renderWhere = async (excludeEventId?: number) => {
      const db = makeBuilder([])
      await new CalendarQueries(db as any).findPersonalConflicts(7, from, to, excludeEventId)
      const { sql, params } = new MySqlDialect().sqlToQuery(db.where.mock.calls[0][0] as SQL)
      return { db, sql: sql.replaceAll('`calendar_events`.', ''), params }
    }

    it('should only match busy events of the owner with a half-open overlap', async () => {
      const { sql, params } = await renderWhere()
      expect(sql).toBe('(`ownerId` = ? and `busyStatus` = ? and `startAt` < ? and `endAt` > ?)')
      expect(params).toEqual([7, 'busy', '2026-03-10 10:00:00.000', '2026-03-10 09:00:00.000'])
    })

    it('should exclude the given event id', async () => {
      const { sql, params } = await renderWhere(42)
      expect(sql).toContain('and `id` <> ?')
      expect(params.at(-1)).toBe(42)
    })

    it('should return at most 10 conflicts', async () => {
      const { db } = await renderWhere()
      expect(CALENDAR_MAX_CONFLICT_RESULTS).toBe(10)
      expect(db.limit).toHaveBeenCalledWith(CALENDAR_MAX_CONFLICT_RESULTS)
    })

    it('should select only the fields exposed by a conflict', async () => {
      const { db } = await renderWhere()
      expect(Object.keys(db.select.mock.calls[0][0])).toEqual(['id', 'title', 'startAt', 'endAt', 'allDay'])
    })
  })

  describe('update', () => {
    it('should return undefined when the update affects no row (event deleted concurrently) and not read it back', async () => {
      const db = makeBuilder([{ affectedRows: 0 }])
      const queries = new CalendarQueries(db as any)
      const findSpy = vi.spyOn(queries, 'findPersonalById')

      await expect(queries.update(10, 7, { title: 'x' })).resolves.toBeUndefined()
      expect(findSpy).not.toHaveBeenCalled()
    })
  })

  describe('delete', () => {
    it('should return false when no row is affected and true when one row is deleted', async () => {
      await expect(new CalendarQueries(makeBuilder([{ affectedRows: 0 }]) as any).delete(10, 7)).resolves.toBe(false)
      await expect(new CalendarQueries(makeBuilder([{ affectedRows: 1 }]) as any).delete(10, 7)).resolves.toBe(true)
    })
  })
})
