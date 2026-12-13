import { sql } from 'drizzle-orm'
import { bigint, boolean, datetime, index, mysqlTable, uniqueIndex, varchar } from 'drizzle-orm/mysql-core'
import { collatedVarchar } from '../../../infrastructure/database/columns.js'
import { DB_TEXT_COLLATION } from '../../../infrastructure/database/constants.js'
import { spaces } from '../../spaces/schemas/spaces.schema.js'
import { users } from '../../users/schemas/users.schema.js'
import {
  CALENDAR_COLOR_DEFAULT,
  CALENDAR_CONFLICT_POLICY,
  CALENDAR_DESCRIPTION_MAX_LENGTH,
  CALENDAR_NAME_MAX_LENGTH,
  CALENDAR_TIMEZONE_DEFAULT,
  CALENDAR_TIMEZONE_MAX_LENGTH,
  type CalendarConflictPolicy
} from '../constants/calendar.js'

/*
  Collaborative calendars. Personal calendars are implicit and are not stored here.
  spaceId: optional 1:1 link to a space (the unique index allows any number of NULL values), cleared if the space is deleted
  disabledAt: set when the calendar is disabled, before its permanent deletion
*/

export const calendars = mysqlTable(
  'calendars',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    name: collatedVarchar('name', { length: CALENDAR_NAME_MAX_LENGTH, collation: DB_TEXT_COLLATION }).notNull(),
    description: collatedVarchar('description', { length: CALENDAR_DESCRIPTION_MAX_LENGTH, collation: DB_TEXT_COLLATION }),
    color: varchar('color', { length: 7 }).notNull().default(CALENDAR_COLOR_DEFAULT),
    timezone: varchar('timezone', { length: CALENDAR_TIMEZONE_MAX_LENGTH }).notNull().default(CALENDAR_TIMEZONE_DEFAULT),
    // `set null`: deleting a space only removes the link, never the calendar and its events.
    spaceId: bigint('spaceId', { mode: 'number', unsigned: true }).references(() => spaces.id, { onDelete: 'set null' }),
    // Plain varchar (not a DB ENUM): the accepted values are enforced by the application.
    conflictPolicy: varchar('conflictPolicy', { length: 16 }).$type<CalendarConflictPolicy>().notNull().default(CALENDAR_CONFLICT_POLICY.WARN),
    enabled: boolean('enabled').default(true).notNull(),
    disabledAt: datetime('disabledAt', { mode: 'date' }),
    createdByUserId: bigint('createdByUserId', { mode: 'number', unsigned: true }).references(() => users.id, {
      onDelete: 'set null'
    }),
    updatedByUserId: bigint('updatedByUserId', { mode: 'number', unsigned: true }).references(() => users.id, {
      onDelete: 'set null'
    }),
    createdAt: datetime('createdAt', { mode: 'date' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    modifiedAt: datetime('modifiedAt', { mode: 'date' }).default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
  },
  (table) => [
    uniqueIndex('calendar_space_uniq').on(table.spaceId),
    index('enabled_disabled').on(table.enabled, table.disabledAt),
    index('created_by').on(table.createdByUserId),
    index('updated_by').on(table.updatedByUserId)
  ]
)
