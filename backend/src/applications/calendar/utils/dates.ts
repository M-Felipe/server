export const MS_PER_DAY = 24 * 60 * 60 * 1000

/* Truncates a date to 00:00:00.000 of its UTC calendar day. */
export function floorUTCDate(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

export function addUTCDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY)
}

/* The database stores `datetime(0)` (second precision): drop the milliseconds so a stored value never differs from the one validated. */
export function truncateToSeconds(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000)
}
