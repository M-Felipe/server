import { Inject, Injectable } from '@nestjs/common'
import { and, asc, eq, getTableColumns, gt, inArray, lt, ne, or, type SQL } from 'drizzle-orm'
import { DB_TOKEN_PROVIDER } from '../../../infrastructure/database/constants.js'
import type { DBSchema } from '../../../infrastructure/database/interfaces/database.interface.js'
import { dbCheckAffectedRows, dbGetInsertedId } from '../../../infrastructure/database/utils.js'
import { users } from '../../users/schemas/users.schema.js'
import { CALENDAR_BUSY_STATUS, CALENDAR_MAX_CONFLICT_RESULTS, CALENDAR_MAX_LIST_RESULTS } from '../constants/calendar.js'
import type { CalendarEvent } from '../schemas/calendar-event.interface.js'
import { calendarEvents } from '../schemas/calendar-events.schema.js'
import { calendars } from '../schemas/calendars.schema.js'

export type CalendarTransaction = Parameters<Parameters<DBSchema['transaction']>[0]>[0]

/* The calendar an event belongs to: the personal one of a user, or a collaborative one. */
export type CalendarEventScope = { ownerId: number } | { calendarId: number }

/*
  A calendar searched for conflicts. The timed events are compared with [from, to), which are instants; the all-day
  events with [dayFrom, dayTo), expressed like their stored civil days (see `toWallClock`).
*/
export type CalendarConflictTarget = CalendarEventScope & { from: Date; to: Date; dayFrom: Date; dayTo: Date }

export type CalendarConflictRow = Pick<CalendarEvent, 'id' | 'calendarId' | 'title' | 'startAt' | 'endAt' | 'allDay' | 'busyStatus'>

/* An event with the name of its author (null when the account no longer exists). */
export type CalendarEventRow = CalendarEvent & {
  creatorLogin: string | null
  creatorFirstName: string | null
  creatorLastName: string | null
}

/*
  Access control is checked by the callers.
  The methods taking a `db` argument can run in the transaction of `withLockedCalendars`.
*/
@Injectable()
export class CalendarQueries {
  constructor(@Inject(DB_TOKEN_PROVIDER) private readonly db: DBSchema) {}

  async findById(id: number, db: DBSchema | CalendarTransaction = this.db): Promise<CalendarEventRow | undefined> {
    const [event] = await this.selectWithCreator(db).where(eq(calendarEvents.id, id)).limit(1)
    return event
  }

  /*
    Runs `work` in a transaction holding the rows of the given calendars, so that the writes checked against one of them
    are serialized. The rows are locked in id order to avoid deadlocks. In READ COMMITTED, the reads made after the lock
    see everything the previous holder has committed.
  */
  withLockedCalendars<T>(calendarIds: number[], work: (tx: CalendarTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction(
      async (tx) => {
        await tx.select({ id: calendars.id }).from(calendars).where(inArray(calendars.id, calendarIds)).orderBy(asc(calendars.id)).for('update')
        return work(tx)
      },
      { isolationLevel: 'read committed' }
    )
  }

  /* Events of the personal calendar of `ownerId` (none if null) and of the given collaborative calendars. */
  async listInRange(ownerId: number | null, calendarIds: number[], from: Date, to: Date): Promise<CalendarEventRow[]> {
    const sources = or(
      ownerId === null ? undefined : eq(calendarEvents.ownerId, ownerId),
      calendarIds.length ? inArray(calendarEvents.calendarId, calendarIds) : undefined
    )
    // Never run the query without a source: it would not be restricted to any calendar.
    if (!sources) {
      return []
    }
    /* An event overlaps the window when it starts before `to` and ends after `from`. */
    return this.selectWithCreator()
      .where(and(sources, lt(calendarEvents.startAt, to), gt(calendarEvents.endAt, from)))
      .orderBy(asc(calendarEvents.startAt), asc(calendarEvents.id))
      .limit(CALENDAR_MAX_LIST_RESULTS)
  }

  /* Busy events of the given calendars overlapping their window. */
  async findConflicts(
    targets: CalendarConflictTarget[],
    excludeEventId?: number,
    db: DBSchema | CalendarTransaction = this.db
  ): Promise<CalendarConflictRow[]> {
    // Never run the query without a target: it would not be restricted to any calendar.
    if (!targets.length) {
      return []
    }
    return db
      .select({
        id: calendarEvents.id,
        calendarId: calendarEvents.calendarId,
        title: calendarEvents.title,
        startAt: calendarEvents.startAt,
        endAt: calendarEvents.endAt,
        allDay: calendarEvents.allDay,
        busyStatus: calendarEvents.busyStatus
      })
      .from(calendarEvents)
      .where(
        and(
          or(...targets.map((target) => this.overlaps(target))),
          eq(calendarEvents.busyStatus, CALENDAR_BUSY_STATUS.BUSY),
          excludeEventId === undefined ? undefined : ne(calendarEvents.id, excludeEventId)
        )
      )
      .orderBy(asc(calendarEvents.startAt), asc(calendarEvents.id))
      .limit(CALENDAR_MAX_CONFLICT_RESULTS)
  }

  async create(values: typeof calendarEvents.$inferInsert, db: DBSchema | CalendarTransaction = this.db): Promise<CalendarEventRow> {
    const id = dbGetInsertedId(await db.insert(calendarEvents).values(values))
    const event = await this.findById(id, db)
    if (!event) {
      throw new Error(`Unable to retrieve the created calendar event (${id})`)
    }
    return event
  }

  async update(
    id: number,
    scope: CalendarEventScope,
    values: Partial<CalendarEvent>,
    db: DBSchema | CalendarTransaction = this.db
  ): Promise<CalendarEventRow | undefined> {
    const isUpdated = dbCheckAffectedRows(
      await db
        .update(calendarEvents)
        .set(values)
        .where(and(eq(calendarEvents.id, id), this.isInScope(scope)))
        .limit(1),
      1,
      false
    )
    if (!isUpdated) {
      return undefined
    }
    return this.findById(id, db)
  }

  async delete(id: number, scope: CalendarEventScope): Promise<boolean> {
    return dbCheckAffectedRows(
      await this.db
        .delete(calendarEvents)
        .where(and(eq(calendarEvents.id, id), this.isInScope(scope)))
        .limit(1),
      1,
      false
    )
  }

  /* Half-open overlap: events that only touch the range (one ends when the other starts) do not conflict. */
  private overlaps(target: CalendarConflictTarget): SQL {
    const inWindow = (allDay: boolean, from: Date, to: Date) =>
      and(eq(calendarEvents.allDay, allDay), lt(calendarEvents.startAt, to), gt(calendarEvents.endAt, from))
    return and(this.isInScope(target), or(inWindow(false, target.from, target.to), inWindow(true, target.dayFrom, target.dayTo))) as SQL
  }

  private isInScope(scope: CalendarEventScope): SQL {
    return 'ownerId' in scope ? eq(calendarEvents.ownerId, scope.ownerId) : eq(calendarEvents.calendarId, scope.calendarId)
  }

  private selectWithCreator(db: DBSchema | CalendarTransaction = this.db) {
    return db
      .select({
        ...getTableColumns(calendarEvents),
        creatorLogin: users.login,
        creatorFirstName: users.firstName,
        creatorLastName: users.lastName
      })
      .from(calendarEvents)
      .leftJoin(users, eq(users.id, calendarEvents.createdByUserId))
  }
}
