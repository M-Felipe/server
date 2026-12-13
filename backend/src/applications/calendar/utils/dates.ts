export const MS_PER_DAY = 24 * 60 * 60 * 1000

// `Intl` also accepts raw offsets (`+02:00`), which are not IANA timezone names.
export function isIanaTimezone(value: string): boolean {
  if (!/^[A-Za-z]/.test(value)) {
    return false
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/*
  All-day events are stored as civil days (`00:00Z`), while timed events are instants. To compare them, one side is
  converted with these helpers. A "wall clock" is the local date and time of a timezone written as if it were UTC.
*/
export function toWallClock(instant: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric'
  }).formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)!.value)
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')))
}

/* The instant at which a timezone reads the given wall clock. On a DST change, a repeated time gives its first
   occurrence and a skipped one (e.g. a day starting at 01:00) is moved forward. */
export function fromWallClock(wall: Date, timeZone: string): Date {
  // The offsets in force a day before and a day after: they only differ when the offset changes in between.
  const candidates = [-MS_PER_DAY, MS_PER_DAY].map((shift) => {
    const probe = new Date(wall.getTime() + shift)
    return wall.getTime() - (toWallClock(probe, timeZone).getTime() - probe.getTime())
  })
  const exact = candidates.filter((instant) => toWallClock(new Date(instant), timeZone).getTime() === wall.getTime())
  return new Date(exact.length ? Math.min(...exact) : Math.max(...candidates))
}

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
