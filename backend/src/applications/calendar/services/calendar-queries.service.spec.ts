import type { SQL } from 'drizzle-orm'
import { MySqlDialect } from 'drizzle-orm/mysql-core'
import { CALENDAR_MAX_CONFLICT_RESULTS, CALENDAR_MAX_LIST_RESULTS } from '../constants/calendar.js'
import { CalendarQueries, type CalendarConflictTarget } from './calendar-queries.service.js'

describe(CalendarQueries.name, () => {
  // Chainable stand-in for the drizzle query builder: every step returns the builder, awaiting it resolves `result`.
  const makeBuilder = (result: unknown) => {
    const builder: Record<string, any> = {}
    for (const step of ['select', 'from', 'leftJoin', 'where', 'orderBy', 'limit', 'update', 'set', 'delete']) {
      builder[step] = vi.fn().mockReturnValue(builder)
    }
    builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject)
    return builder
  }

  const render = (condition: unknown) => {
    const { sql, params } = new MySqlDialect().sqlToQuery(condition as SQL)
    return { sql: sql.replaceAll('`calendar_events`.', ''), params }
  }

  describe('listInRange', () => {
    const from = new Date('2026-03-01T00:00:00Z')
    const to = new Date('2026-04-01T00:00:00Z')
    const range = ['2026-04-01 00:00:00.000', '2026-03-01 00:00:00.000']

    it('should cap the number of returned events and order them by start then id', async () => {
      const db = makeBuilder([])
      await new CalendarQueries(db as any).listInRange(7, [], from, to)

      expect(CALENDAR_MAX_LIST_RESULTS).toBe(5000)
      expect(db.limit).toHaveBeenCalledTimes(1)
      expect(db.limit).toHaveBeenCalledWith(CALENDAR_MAX_LIST_RESULTS)
      expect(db.orderBy.mock.calls[0].map((order: unknown) => render(order).sql)).toEqual(['`startAt` asc', '`id` asc'])
    })

    it.each([
      ['the personal calendar', 7, [], '(`ownerId` = ? and `startAt` < ? and `endAt` > ?)', [7]],
      ['collaborative calendars', null, [3, 5], '(`calendarId` in (?, ?) and `startAt` < ? and `endAt` > ?)', [3, 5]],
      ['both', 7, [3], '((`ownerId` = ? or `calendarId` in (?)) and `startAt` < ? and `endAt` > ?)', [7, 3]]
    ])('should restrict the events to %s', async (_name, ownerId, calendarIds, sql, params) => {
      const db = makeBuilder([])
      await new CalendarQueries(db as any).listInRange(ownerId, calendarIds, from, to)
      expect(render(db.where.mock.calls[0][0])).toEqual({ sql, params: [...params, ...range] })
    })

    it('should not query anything without a source', async () => {
      const db = makeBuilder([])
      await expect(new CalendarQueries(db as any).listInRange(null, [], from, to)).resolves.toEqual([])
      expect(db.select).not.toHaveBeenCalled()
    })

    it('should only select the name of the author', async () => {
      const db = makeBuilder([])
      await new CalendarQueries(db as any).listInRange(7, [], from, to)
      const selected = Object.keys(db.select.mock.calls[0][0])
      expect(selected).toEqual(expect.arrayContaining(['creatorLogin', 'creatorFirstName', 'creatorLastName']))
      expect(selected).not.toContain('password')
    })
  })

  describe('findConflicts', () => {
    const from = new Date('2026-03-10T09:00:00Z')
    const to = new Date('2026-03-10T10:00:00Z')
    const dayFrom = new Date('2026-03-10T06:00:00Z')
    const dayTo = new Date('2026-03-10T07:00:00Z')
    const window = { from, to, dayFrom, dayTo }
    const inWindow = '(`allDay` = ? and `startAt` < ? and `endAt` > ?)'
    const params = [false, '2026-03-10 10:00:00.000', '2026-03-10 09:00:00.000', true, '2026-03-10 07:00:00.000', '2026-03-10 06:00:00.000']

    // Renders the drizzle condition to check the real SQL; the behaviour against a database is covered by the e2e suite.
    const find = async (targets: CalendarConflictTarget[], excludeEventId?: number) => {
      const db = makeBuilder([])
      await new CalendarQueries(db as any).findConflicts(targets, excludeEventId)
      return { db, ...render(db.where.mock.calls[0][0]) }
    }

    it('should only match the busy events of the calendar, timed and all-day ones in their own window', async () => {
      const res = await find([{ ownerId: 7, ...window }])
      expect(res.sql).toBe(`((\`ownerId\` = ? and (${inWindow} or ${inWindow})) and \`busyStatus\` = ?)`)
      expect(res.params).toEqual([7, ...params, 'busy'])
    })

    it('should search every calendar at once and exclude the given event', async () => {
      const res = await find(
        [
          { ownerId: 7, ...window },
          { calendarId: 3, ...window }
        ],
        42
      )
      expect(res.sql).toContain('`ownerId` = ?')
      expect(res.sql).toContain('`calendarId` = ?')
      expect(res.sql).toContain('and `busyStatus` = ? and `id` <> ?')
      expect(res.params).toEqual([7, ...params, 3, ...params, 'busy', 42])
    })

    it('should return at most 20 conflicts, selecting only the needed fields', async () => {
      const { db } = await find([{ calendarId: 3, ...window }])
      expect(CALENDAR_MAX_CONFLICT_RESULTS).toBe(20)
      expect(db.limit).toHaveBeenCalledWith(CALENDAR_MAX_CONFLICT_RESULTS)
      expect(Object.keys(db.select.mock.calls[0][0])).toEqual(['id', 'calendarId', 'title', 'startAt', 'endAt', 'allDay', 'busyStatus'])
    })

    it('should not query anything without a calendar', async () => {
      const db = makeBuilder([])
      await expect(new CalendarQueries(db as any).findConflicts([])).resolves.toEqual([])
      expect(db.select).not.toHaveBeenCalled()
    })
  })

  describe('withLockedCalendars', () => {
    it('should lock the calendars in id order, then run the work in a READ COMMITTED transaction', async () => {
      const tx = makeBuilder([])
      tx.for = vi.fn().mockReturnValue(tx)
      const transaction = vi.fn((work: (t: unknown) => unknown) => work(tx))
      const work = vi.fn().mockResolvedValue('done')

      await expect(new CalendarQueries({ transaction } as any).withLockedCalendars([8, 3], work)).resolves.toBe('done')

      expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'read committed' })
      expect(new MySqlDialect().sqlToQuery(tx.where.mock.calls[0][0]).params).toEqual([8, 3])
      expect(new MySqlDialect().sqlToQuery(tx.orderBy.mock.calls[0][0]).sql).toBe('`calendars`.`id` asc')
      expect(tx.for).toHaveBeenCalledWith('update')
      expect(tx.for.mock.invocationCallOrder[0]).toBeLessThan(work.mock.invocationCallOrder[0])
      expect(work).toHaveBeenCalledWith(tx)
    })
  })

  describe('update', () => {
    it('should return undefined when the update affects no row (event deleted concurrently) and not read it back', async () => {
      const db = makeBuilder([{ affectedRows: 0 }])
      const queries = new CalendarQueries(db as any)
      const findSpy = vi.spyOn(queries, 'findById')

      await expect(queries.update(10, { ownerId: 7 }, { title: 'x' })).resolves.toBeUndefined()
      expect(findSpy).not.toHaveBeenCalled()
    })
  })

  describe('delete', () => {
    it('should return false when no row is affected and true when one row is deleted', async () => {
      await expect(new CalendarQueries(makeBuilder([{ affectedRows: 0 }]) as any).delete(10, { ownerId: 7 })).resolves.toBe(false)
      await expect(new CalendarQueries(makeBuilder([{ affectedRows: 1 }]) as any).delete(10, { calendarId: 3 })).resolves.toBe(true)
    })
  })
})
