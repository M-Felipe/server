import { sql } from 'drizzle-orm'
import { bigint, check, datetime, index, mysqlTable, tinyint, unique } from 'drizzle-orm/mysql-core'
import { groups } from '../../users/schemas/groups.schema.js'
import { users } from '../../users/schemas/users.schema.js'
import { CALENDAR_ROLE, type CalendarRole } from '../constants/calendar.js'
import { calendars } from './calendars.schema.js'

/*
  A member is either a user (including a guest) or a group, never both.
  role:
    0: free/busy
    1: viewer
    2: editor
    3: manager (users only)
*/

export const calendarMembers = mysqlTable(
  'calendar_members',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    calendarId: bigint('calendarId', { mode: 'number', unsigned: true })
      .references(() => calendars.id, { onDelete: 'cascade' })
      .notNull(),
    userId: bigint('userId', { mode: 'number', unsigned: true }).references(() => users.id, { onDelete: 'cascade' }),
    groupId: bigint('groupId', { mode: 'number', unsigned: true }).references(() => groups.id, { onDelete: 'cascade' }),
    role: tinyint('role', { unsigned: true }).$type<CalendarRole>().default(CALENDAR_ROLE.VIEWER).notNull(),
    addedByUserId: bigint('addedByUserId', { mode: 'number', unsigned: true }).references(() => users.id, {
      onDelete: 'set null'
    }),
    createdAt: datetime('createdAt', { mode: 'date' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    modifiedAt: datetime('modifiedAt', { mode: 'date' }).default(sql`CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`)
  },
  (table) => [
    unique('calendar_user_uniq').on(table.calendarId, table.userId),
    unique('calendar_group_uniq').on(table.calendarId, table.groupId),
    index('calendar_idx').on(table.calendarId),
    index('user_idx').on(table.userId),
    index('group_idx').on(table.groupId),
    index('role_idx').on(table.role),
    index('added_by').on(table.addedByUserId),
    check('calendar_members_target_check', sql`(${table.userId} IS NULL) <> (${table.groupId} IS NULL)`),
    check('calendar_members_role_check', sql`${table.role} BETWEEN 0 AND 3`),
    check('calendar_members_group_role_check', sql`${table.groupId} IS NULL OR ${table.role} < 3`)
  ]
)
