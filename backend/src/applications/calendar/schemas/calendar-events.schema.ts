import { sql } from 'drizzle-orm'
import { bigint, boolean, check, datetime, index, mysqlTable, text, varchar } from 'drizzle-orm/mysql-core'
import { collatedVarchar } from '../../../infrastructure/database/columns.js'
import { DB_TEXT_COLLATION } from '../../../infrastructure/database/constants.js'
import { spaces } from '../../spaces/schemas/spaces.schema.js'
import { users } from '../../users/schemas/users.schema.js'
import { CALENDAR_BUSY_STATUS, type CalendarBusyStatus } from '../constants/calendar.js'

/*
  ownerId: defined for a personal event (spaceId must be null)
  spaceId: defined for a space event (ownerId must be null)
*/

export const calendarEvents = mysqlTable(
  'calendar_events',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    ownerId: bigint('ownerId', { mode: 'number', unsigned: true }).references(() => users.id, { onDelete: 'cascade' }),
    spaceId: bigint('spaceId', { mode: 'number', unsigned: true }).references(() => spaces.id, { onDelete: 'cascade' }),
    createdByUserId: bigint('createdByUserId', { mode: 'number', unsigned: true }).references(() => users.id, {
      onDelete: 'set null'
    }),
    updatedByUserId: bigint('updatedByUserId', { mode: 'number', unsigned: true }).references(() => users.id, {
      onDelete: 'set null'
    }),
    title: collatedVarchar('title', { length: 255, collation: DB_TEXT_COLLATION }).notNull(),
    description: text('description'),
    startAt: datetime('startAt', { mode: 'date' }).notNull(),
    endAt: datetime('endAt', { mode: 'date' }).notNull(),
    allDay: boolean('allDay').default(false).notNull(),
    // Plain varchar (not a DB ENUM): the accepted values are enforced by the DTOs.
    busyStatus: varchar('busyStatus', { length: 16 }).$type<CalendarBusyStatus>().notNull().default(CALENDAR_BUSY_STATUS.BUSY),
    location: collatedVarchar('location', { length: 255, collation: DB_TEXT_COLLATION }),
    meetingUrl: varchar('meetingUrl', { length: 2084 }),
    createdAt: datetime('createdAt', { mode: 'date' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    modifiedAt: datetime('modifiedAt', { mode: 'date' }).default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
  },
  (table) => [
    index('owner_range').on(table.ownerId, table.startAt, table.endAt),
    index('space_range').on(table.spaceId, table.startAt, table.endAt),
    index('created_by').on(table.createdByUserId),
    index('updated_by').on(table.updatedByUserId),
    check(
      'calendar_events_scope_check',
      sql`(${table.ownerId} IS NOT NULL AND ${table.spaceId} IS NULL) OR (${table.ownerId} IS NULL AND ${table.spaceId} IS NOT NULL)`
    ),
    check('calendar_events_range_check', sql`${table.endAt} > ${table.startAt}`)
  ]
)
