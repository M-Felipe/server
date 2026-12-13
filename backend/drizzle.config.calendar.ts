import { Config, defineConfig } from 'drizzle-kit'
import { configLoader } from './src/configuration/config.loader.js'
import { CALENDAR_MIGRATIONS_TABLE } from './src/infrastructure/database/constants.js'

// Isolated calendar migrations: only the calendar schema is read, so the official
// migrations are never affected by calendar changes and vice versa.
// The dedicated history table must match the one used by the boot migration
// (scripts/migrate.ts), otherwise the CLI would record into the official history table.
export default defineConfig({
  schema: './src/applications/calendar/schemas/index.ts',
  out: './migrations-calendar',
  strict: false,
  dialect: 'mysql',
  url: configLoader().mysql.url,
  migrations: { table: CALENDAR_MIGRATIONS_TABLE },
  tablesFilter: ['calendar_events', 'calendars', 'calendar_members', 'calendar_user_preferences']
} as Config)
