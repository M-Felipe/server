import { Inject, Injectable } from '@nestjs/common'
import { and, asc, eq, gt, lt, ne } from 'drizzle-orm'
import { DB_TOKEN_PROVIDER } from '../../../infrastructure/database/constants.js'
import type { DBSchema } from '../../../infrastructure/database/interfaces/database.interface.js'
import { dbCheckAffectedRows, dbGetInsertedId } from '../../../infrastructure/database/utils.js'
import { CALENDAR_BUSY_STATUS, CALENDAR_MAX_CONFLICT_RESULTS, CALENDAR_MAX_LIST_RESULTS } from '../constants/calendar.js'
import type { CalendarConflict } from '../interfaces/calendar-event-props.interface.js'
import type { CalendarEvent } from '../schemas/calendar-event.interface.js'
import { calendarEvents } from '../schemas/calendar-events.schema.js'

@Injectable()
export class CalendarQueries {
  constructor(@Inject(DB_TOKEN_PROVIDER) private readonly db: DBSchema) {}

  async findPersonalById(ownerId: number, id: number): Promise<CalendarEvent | undefined> {
    const [event] = await this.db
      .select()
      .from(calendarEvents)
      .where(and(eq(calendarEvents.id, id), eq(calendarEvents.ownerId, ownerId)))
      .limit(1)
    return event
  }

  listPersonal(ownerId: number, from: Date, to: Date): Promise<CalendarEvent[]> {
    /* An event overlaps the window when it starts before `to` and ends after `from`. */
    return this.db
      .select()
      .from(calendarEvents)
      .where(and(eq(calendarEvents.ownerId, ownerId), lt(calendarEvents.startAt, to), gt(calendarEvents.endAt, from)))
      .orderBy(asc(calendarEvents.startAt), asc(calendarEvents.id))
      .limit(CALENDAR_MAX_LIST_RESULTS)
  }

  findPersonalConflicts(ownerId: number, from: Date, to: Date, excludeEventId?: number): Promise<CalendarConflict[]> {
    /* Half-open overlap: events that only touch the range (one ends when the other starts) do not conflict. */
    return this.db
      .select({
        id: calendarEvents.id,
        title: calendarEvents.title,
        startAt: calendarEvents.startAt,
        endAt: calendarEvents.endAt,
        allDay: calendarEvents.allDay
      })
      .from(calendarEvents)
      .where(
        and(
          eq(calendarEvents.ownerId, ownerId),
          eq(calendarEvents.busyStatus, CALENDAR_BUSY_STATUS.BUSY),
          lt(calendarEvents.startAt, to),
          gt(calendarEvents.endAt, from),
          excludeEventId === undefined ? undefined : ne(calendarEvents.id, excludeEventId)
        )
      )
      .orderBy(asc(calendarEvents.startAt), asc(calendarEvents.id))
      .limit(CALENDAR_MAX_CONFLICT_RESULTS)
  }

  async create(values: typeof calendarEvents.$inferInsert): Promise<CalendarEvent> {
    const id = dbGetInsertedId(await this.db.insert(calendarEvents).values(values))
    const event = await this.findPersonalById(values.ownerId as number, id)
    if (!event) {
      throw new Error(`Unable to retrieve the created calendar event (${id})`)
    }
    return event
  }

  async update(id: number, ownerId: number, values: Partial<CalendarEvent>): Promise<CalendarEvent | undefined> {
    const isUpdated = dbCheckAffectedRows(
      await this.db
        .update(calendarEvents)
        .set(values)
        .where(and(eq(calendarEvents.id, id), eq(calendarEvents.ownerId, ownerId)))
        .limit(1),
      1,
      false
    )
    if (!isUpdated) {
      return undefined
    }
    return this.findPersonalById(ownerId, id)
  }

  async delete(id: number, ownerId: number): Promise<boolean> {
    return dbCheckAffectedRows(
      await this.db
        .delete(calendarEvents)
        .where(and(eq(calendarEvents.id, id), eq(calendarEvents.ownerId, ownerId)))
        .limit(1),
      1,
      false
    )
  }
}
