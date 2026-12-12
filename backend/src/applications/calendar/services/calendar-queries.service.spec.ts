import { CALENDAR_MAX_LIST_RESULTS } from '../constants/calendar.js'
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
