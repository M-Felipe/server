import { fromWallClock, toWallClock } from './dates.js'

describe('timezone conversions', () => {
  it.each([
    ['America/Sao_Paulo', '2026-03-10T00:00:00Z', '2026-03-10T03:00:00Z'],
    ['Asia/Tokyo', '2026-03-10T00:00:00Z', '2026-03-09T15:00:00Z'],
    ['Asia/Kolkata', '2026-03-10T00:00:00Z', '2026-03-09T18:30:00Z'],
    ['Pacific/Kiritimati', '2026-03-10T00:00:00Z', '2026-03-09T10:00:00Z'],
    ['UTC', '2026-03-10T00:00:00Z', '2026-03-10T00:00:00Z'],
    // before and after the change to summer time
    ['Europe/Paris', '2026-03-29T00:00:00Z', '2026-03-28T23:00:00Z'],
    ['Europe/Paris', '2026-03-30T00:00:00Z', '2026-03-29T22:00:00Z']
  ])('should convert a wall clock of %s both ways', (zone, wall, instant) => {
    expect(fromWallClock(new Date(wall), zone)).toEqual(new Date(instant))
    expect(toWallClock(new Date(instant), zone)).toEqual(new Date(wall))
  })

  it('should move a skipped time forward and keep the first occurrence of a repeated one', () => {
    // 02:30 does not exist on the 29th of March in Paris, and happens twice on the 25th of October.
    expect(fromWallClock(new Date('2026-03-29T02:30:00Z'), 'Europe/Paris')).toEqual(new Date('2026-03-29T01:30:00Z'))
    expect(fromWallClock(new Date('2026-10-25T02:30:00Z'), 'Europe/Paris')).toEqual(new Date('2026-10-25T00:30:00Z'))
    // A day starting at 01:00 (Santiago skips midnight) begins at its first instant.
    expect(fromWallClock(new Date('2026-09-06T00:00:00Z'), 'America/Santiago')).toEqual(new Date('2026-09-06T04:00:00Z'))
  })
})
