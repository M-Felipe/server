import { sql } from 'drizzle-orm'
import { bigint, boolean, check, datetime, index, mysqlTable, unique, varchar } from 'drizzle-orm/mysql-core'
import { users } from '../../users/schemas/users.schema.js'
import type { CalendarSourceKey } from '../constants/calendar.js'
import { calendars } from './calendars.schema.js'

/*
  Display and notification preferences of a user, one row per calendar source.
  The personal calendar is not stored in `calendars`: it is identified by isPersonal (calendarId is then null).
  sourceKey ('personal' or 'cal:<id>') makes the row unique, as a unique index ignores NULL calendarId values.
*/

export const calendarUserPreferences = mysqlTable(
  'calendar_user_preferences',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    userId: bigint('userId', { mode: 'number', unsigned: true })
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    calendarId: bigint('calendarId', { mode: 'number', unsigned: true }).references(() => calendars.id, { onDelete: 'cascade' }),
    isPersonal: boolean('isPersonal').default(false).notNull(),
    sourceKey: varchar('sourceKey', { length: 32 }).$type<CalendarSourceKey>().notNull(),
    visibleInOverlay: boolean('visibleInOverlay').default(true).notNull(),
    colorOverride: varchar('colorOverride', { length: 7 }),
    notifyOnEvents: boolean('notifyOnEvents').default(false).notNull(),
    includeInConflictCheck: boolean('includeInConflictCheck').default(true).notNull(),
    modifiedAt: datetime('modifiedAt', { mode: 'date' }).default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
  },
  (table) => [
    unique('user_source_uniq').on(table.userId, table.sourceKey),
    index('calendar_idx').on(table.calendarId),
    check(
      'calendar_user_preferences_source_check',
      sql`(${table.isPersonal} = true AND ${table.calendarId} IS NULL) OR (${table.isPersonal} = false AND ${table.calendarId} IS NOT NULL)`
    )
  ]
)
