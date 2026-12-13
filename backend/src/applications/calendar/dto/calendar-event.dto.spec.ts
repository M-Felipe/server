import {
  calendarConflictsSchema,
  createCalendarEventSchema,
  deleteCalendarEventQuerySchema,
  listCalendarEventsSchema,
  updateCalendarEventSchema
} from './calendar-event.dto.js'

describe('Calendar event DTO schemas', () => {
  describe('createCalendarEventSchema', () => {
    const valid = {
      title: 'Meeting',
      startAt: '2026-03-10T09:00:00Z',
      endAt: '2026-03-10T10:00:00Z'
    }

    const issuePaths = (input: unknown): string[] => {
      const result = createCalendarEventSchema.safeParse(input)
      return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'))
    }

    it('should accept a minimal valid payload, parse dates and default allDay to false', () => {
      const result = createCalendarEventSchema.safeParse(valid)
      expect(result.success).toBe(true)
      expect(result.data).toEqual({
        title: 'Meeting',
        startAt: new Date('2026-03-10T09:00:00Z'),
        endAt: new Date('2026-03-10T10:00:00Z'),
        allDay: false
      })
      expect(result.data!.startAt).toBeInstanceOf(Date)
      expect(result.data!.endAt).toBeInstanceOf(Date)
    })

    it('should accept a full payload with http and https meeting URLs', () => {
      for (const meetingUrl of ['http://example.com/room', 'https://example.com/room?x=1']) {
        const result = createCalendarEventSchema.safeParse({
          ...valid,
          description: 'details',
          location: 'Room 1',
          meetingUrl,
          allDay: true
        })
        expect(result.success).toBe(true)
        expect(result.data).toMatchObject({ description: 'details', location: 'Room 1', meetingUrl, allDay: true })
      }
    })

    it('should accept null description, location and meetingUrl', () => {
      const result = createCalendarEventSchema.safeParse({ ...valid, description: null, location: null, meetingUrl: null })
      expect(result.success).toBe(true)
    })

    it('should convert dates with a timezone offset to the same instant', () => {
      const result = createCalendarEventSchema.safeParse({
        ...valid,
        startAt: '2026-03-10T09:00:00-03:00',
        endAt: '2026-03-10T17:00:00+02:00'
      })
      expect(result.success).toBe(true)
      expect(result.data!.startAt.toISOString()).toBe('2026-03-10T12:00:00.000Z')
      expect(result.data!.endAt.toISOString()).toBe('2026-03-10T15:00:00.000Z')
    })

    it('should reject a missing or empty title', () => {
      expect(createCalendarEventSchema.safeParse({ ...valid, title: '' }).success).toBe(false)
      expect(createCalendarEventSchema.safeParse({ startAt: valid.startAt, endAt: valid.endAt }).success).toBe(false)
    })

    it('should enforce the title length limit (255)', () => {
      expect(createCalendarEventSchema.safeParse({ ...valid, title: 'a'.repeat(255) }).success).toBe(true)
      expect(issuePaths({ ...valid, title: 'a'.repeat(256) })).toEqual(['title'])
    })

    it('should enforce the description length limit (10000)', () => {
      expect(createCalendarEventSchema.safeParse({ ...valid, description: 'a'.repeat(10_000) }).success).toBe(true)
      expect(issuePaths({ ...valid, description: 'a'.repeat(10_001) })).toEqual(['description'])
    })

    it('should enforce the location length limit (255)', () => {
      expect(createCalendarEventSchema.safeParse({ ...valid, location: 'a'.repeat(255) }).success).toBe(true)
      expect(issuePaths({ ...valid, location: 'a'.repeat(256) })).toEqual(['location'])
    })

    it.each(['ftp://example.com/room', 'javascript:alert(1)', '/relative/path', 'example.com/room', 'room', ''])(
      'should reject the invalid meetingUrl %j',
      (meetingUrl) => {
        expect(createCalendarEventSchema.safeParse({ ...valid, meetingUrl }).success).toBe(false)
      }
    )

    it.each(['2026-03-10T09:00:00', '2026-03-10', '2026-03-10 09:00:00Z', 'not-a-date', ''])(
      'should reject startAt without a valid offset: %j',
      (startAt) => {
        expect(createCalendarEventSchema.safeParse({ ...valid, startAt }).success).toBe(false)
      }
    )

    it.each(['2026-03-10T10:00:00', '2026-03-10', 'not-a-date', ''])('should reject endAt without a valid offset: %j', (endAt) => {
      expect(createCalendarEventSchema.safeParse({ ...valid, endAt }).success).toBe(false)
    })

    it('should reject a numeric timestamp', () => {
      expect(createCalendarEventSchema.safeParse({ ...valid, startAt: Date.now() }).success).toBe(false)
    })

    it('should reject endAt equal to startAt', () => {
      expect(issuePaths({ ...valid, endAt: valid.startAt })).toEqual(['endAt'])
    })

    it('should reject endAt before startAt', () => {
      expect(issuePaths({ ...valid, startAt: valid.endAt, endAt: valid.startAt })).toEqual(['endAt'])
    })

    it('should compare instants rather than strings when offsets differ', () => {
      // 10:00+02:00 (08:00Z) is before 09:00Z
      expect(issuePaths({ ...valid, startAt: '2026-03-10T09:00:00Z', endAt: '2026-03-10T10:00:00+02:00' })).toEqual(['endAt'])
    })

    it('should reject a non-boolean allDay', () => {
      expect(createCalendarEventSchema.safeParse({ ...valid, allDay: 'true' }).success).toBe(false)
    })

    it('should trim the title and reject a blank one', () => {
      expect(createCalendarEventSchema.safeParse({ ...valid, title: '  Meeting  ' }).data!.title).toBe('Meeting')
      expect(createCalendarEventSchema.safeParse({ ...valid, title: '   ' }).success).toBe(false)
    })

    it('should drop the milliseconds of startAt and endAt (the DB stores datetime(0))', () => {
      const result = createCalendarEventSchema.safeParse({ ...valid, startAt: '2026-03-10T09:00:00.900Z', endAt: '2026-03-10T10:00:00.100Z' })
      expect(result.success).toBe(true)
      expect(result.data!.startAt.toISOString()).toBe('2026-03-10T09:00:00.000Z')
      expect(result.data!.endAt.toISOString()).toBe('2026-03-10T10:00:00.000Z')
    })

    it('should reject a timed range that becomes empty once the milliseconds are dropped', () => {
      expect(issuePaths({ ...valid, startAt: '2026-03-10T09:00:00.100Z', endAt: '2026-03-10T09:00:00.900Z' })).toEqual(['endAt'])
    })

    describe('allDay range', () => {
      const allDay = { title: 'Holiday', allDay: true }

      it('should accept the same day for startAt and endAt (a single-day event)', () => {
        expect(
          createCalendarEventSchema.safeParse({ ...allDay, startAt: '2026-03-10T00:00:00.000Z', endAt: '2026-03-10T00:00:00.000Z' }).success
        ).toBe(true)
      })

      it('should accept different times of the same UTC day', () => {
        expect(createCalendarEventSchema.safeParse({ ...allDay, startAt: '2026-03-10T15:00:00Z', endAt: '2026-03-10T01:00:00Z' }).success).toBe(true)
      })

      it('should reject an endAt on a day before the startAt day', () => {
        expect(issuePaths({ ...allDay, startAt: '2026-03-11T00:00:00Z', endAt: '2026-03-10T23:59:59Z' })).toEqual(['endAt'])
      })

      it('should still reject the same instant for a timed event', () => {
        expect(issuePaths({ title: 'Timed', allDay: false, startAt: '2026-03-10T00:00:00Z', endAt: '2026-03-10T00:00:00Z' })).toEqual(['endAt'])
      })

      it('should not throw on an invalid date when allDay is set (reports the field issue only)', () => {
        const result = createCalendarEventSchema.safeParse({ ...allDay, startAt: 'not-a-date', endAt: '2026-03-10T00:00:00Z' })
        expect(result.success).toBe(false)
        expect(result.error!.issues.map((issue) => issue.path.join('.'))).toEqual(['startAt'])
      })

      // Contract: the client sends the calendar date as `YYYY-MM-DDT00:00:00.000Z`. An offset is converted to its UTC instant
      // (it may land on another UTC day), so clients must not use offsets for all-day events.
      it('should convert an offset to its UTC instant (documents why all-day clients must send UTC midnight)', () => {
        const result = createCalendarEventSchema.safeParse({ ...allDay, startAt: '2026-03-10T01:00:00+02:00', endAt: '2026-03-10T01:00:00+02:00' })
        expect(result.success).toBe(true)
        expect(result.data!.startAt.toISOString()).toBe('2026-03-09T23:00:00.000Z')
      })
    })
  })

  describe('updateCalendarEventSchema', () => {
    it('should reject an empty payload (PATCH {})', () => {
      const result = updateCalendarEventSchema.safeParse({})
      expect(result.success).toBe(false)
    })

    it('should reject a payload with only unknown fields', () => {
      expect(updateCalendarEventSchema.safeParse({ ownerId: 1 }).success).toBe(false)
    })

    it('should trim the title and reject a blank one', () => {
      expect(updateCalendarEventSchema.safeParse({ title: '  New  ' }).data).toEqual({ title: 'New' })
      expect(updateCalendarEventSchema.safeParse({ title: '   ' }).success).toBe(false)
    })

    it('should drop the milliseconds of the dates', () => {
      const result = updateCalendarEventSchema.safeParse({ startAt: '2026-03-10T09:00:00.900Z', endAt: '2026-03-10T10:00:00.100Z' })
      expect(result.data).toEqual({ startAt: new Date('2026-03-10T09:00:00.000Z'), endAt: new Date('2026-03-10T10:00:00.000Z') })
    })

    it('should accept a partial update with only the title', () => {
      const result = updateCalendarEventSchema.safeParse({ title: 'New title' })
      expect(result.success).toBe(true)
      expect(result.data).toEqual({ title: 'New title' })
    })

    it('should accept only startAt', () => {
      const result = updateCalendarEventSchema.safeParse({ startAt: '2026-03-10T09:00:00Z' })
      expect(result.success).toBe(true)
      expect(result.data).toEqual({ startAt: new Date('2026-03-10T09:00:00Z') })
    })

    it('should accept only endAt', () => {
      const result = updateCalendarEventSchema.safeParse({ endAt: '2026-03-10T09:00:00Z' })
      expect(result.success).toBe(true)
      expect(result.data).toEqual({ endAt: new Date('2026-03-10T09:00:00Z') })
    })

    it('should accept both dates when endAt is after startAt', () => {
      const result = updateCalendarEventSchema.safeParse({ startAt: '2026-03-10T09:00:00Z', endAt: '2026-03-10T10:00:00Z' })
      expect(result.success).toBe(true)
    })

    it('should not validate the range (the manager does it after merging with the stored event and normalizing allDay)', () => {
      // all-day events accept the same day; the final range check (400) belongs to the manager
      expect(updateCalendarEventSchema.safeParse({ startAt: '2026-03-10T00:00:00Z', endAt: '2026-03-10T00:00:00Z', allDay: true }).success).toBe(true)
      expect(updateCalendarEventSchema.safeParse({ startAt: '2026-03-10T10:00:00Z', endAt: '2026-03-10T09:00:00Z' }).success).toBe(true)
    })

    it('should accept nullable description, location and meetingUrl and toggling allDay', () => {
      const result = updateCalendarEventSchema.safeParse({ description: null, location: null, meetingUrl: null, allDay: false })
      expect(result.success).toBe(true)
      expect(result.data).toEqual({ description: null, location: null, meetingUrl: null, allDay: false })
    })

    it('should reject an empty or too long title', () => {
      expect(updateCalendarEventSchema.safeParse({ title: '' }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ title: 'a'.repeat(256) }).success).toBe(false)
    })

    it('should reject too long description and location', () => {
      expect(updateCalendarEventSchema.safeParse({ description: 'a'.repeat(10_001) }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ location: 'a'.repeat(256) }).success).toBe(false)
    })

    it('should reject invalid meetingUrl values', () => {
      expect(updateCalendarEventSchema.safeParse({ meetingUrl: 'ftp://example.com' }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ meetingUrl: '/relative' }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ meetingUrl: 'https://example.com/room' }).success).toBe(true)
    })

    it('should reject dates without offset', () => {
      expect(updateCalendarEventSchema.safeParse({ startAt: '2026-03-10T09:00:00' }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ endAt: '2026-03-10T09:00:00' }).success).toBe(false)
    })
  })

  describe('busyStatus and ignoreConflicts', () => {
    const timed = { title: 'Meeting', startAt: '2026-03-10T09:00:00Z', endAt: '2026-03-10T10:00:00Z' }

    it.each(['busy', 'free'])('should accept busyStatus %j on create and update', (busyStatus) => {
      expect(createCalendarEventSchema.safeParse({ ...timed, busyStatus }).data).toMatchObject({ busyStatus })
      expect(updateCalendarEventSchema.safeParse({ busyStatus }).data).toEqual({ busyStatus })
    })

    it.each(['BUSY', 'tentative', '', null, true])('should reject the invalid busyStatus %j on create and update', (busyStatus) => {
      expect(createCalendarEventSchema.safeParse({ ...timed, busyStatus }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ busyStatus }).success).toBe(false)
    })

    it('should not apply a busyStatus default (it depends on allDay and is resolved by the manager)', () => {
      expect(createCalendarEventSchema.safeParse(timed).data).not.toHaveProperty('busyStatus')
      expect(createCalendarEventSchema.safeParse({ ...timed, allDay: true }).data).not.toHaveProperty('busyStatus')
    })

    it('should accept a boolean ignoreConflicts and reject other types', () => {
      expect(createCalendarEventSchema.safeParse({ ...timed, ignoreConflicts: true }).data).toMatchObject({ ignoreConflicts: true })
      expect(updateCalendarEventSchema.safeParse({ title: 'x', ignoreConflicts: false }).data).toEqual({ title: 'x', ignoreConflicts: false })
      expect(createCalendarEventSchema.safeParse({ ...timed, ignoreConflicts: 'true' }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ title: 'x', ignoreConflicts: 1 }).success).toBe(false)
    })

    it('should reject an update carrying only ignoreConflicts (nothing to persist)', () => {
      expect(updateCalendarEventSchema.safeParse({ ignoreConflicts: true }).success).toBe(false)
    })
  })

  describe('calendarConflictsSchema', () => {
    const valid = { startAt: '2026-03-10T09:00:00Z', endAt: '2026-03-10T10:00:00Z' }

    const issuePaths = (input: unknown): string[] => {
      const result = calendarConflictsSchema.safeParse(input)
      return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'))
    }

    it('should parse a minimal query, default allDay to false and leave busyStatus unset', () => {
      expect(calendarConflictsSchema.safeParse(valid).data).toEqual({
        startAt: new Date(valid.startAt),
        endAt: new Date(valid.endAt),
        allDay: false
      })
    })

    it('should accept every optional field', () => {
      const result = calendarConflictsSchema.safeParse({ ...valid, busyStatus: 'free', excludeEventId: 12, timezone: 'America/Sao_Paulo' })
      expect(result.data).toMatchObject({ busyStatus: 'free', excludeEventId: 12, timezone: 'America/Sao_Paulo' })
    })

    it('should convert offsets and drop the milliseconds like the create schema', () => {
      const result = calendarConflictsSchema.safeParse({ startAt: '2026-03-10T09:00:00.900-03:00', endAt: '2026-03-10T10:00:00.100-03:00' })
      expect(result.data!.startAt.toISOString()).toBe('2026-03-10T12:00:00.000Z')
      expect(result.data!.endAt.toISOString()).toBe('2026-03-10T13:00:00.000Z')
    })

    it('should reject dates without offset or missing', () => {
      expect(issuePaths({ ...valid, startAt: '2026-03-10T09:00:00' })).toEqual(['startAt'])
      expect(issuePaths({ startAt: valid.startAt })).toEqual(['endAt'])
    })

    it('should reject a timed range where endAt is not after startAt', () => {
      expect(issuePaths({ ...valid, endAt: valid.startAt })).toEqual(['endAt'])
      expect(issuePaths({ startAt: valid.endAt, endAt: valid.startAt })).toEqual(['endAt'])
    })

    it('should accept the same day for an all-day range and reject an earlier end day', () => {
      expect(issuePaths({ allDay: true, startAt: '2026-03-10T00:00:00Z', endAt: '2026-03-10T00:00:00Z' })).toEqual([])
      expect(issuePaths({ allDay: true, startAt: '2026-03-11T00:00:00Z', endAt: '2026-03-10T00:00:00Z' })).toEqual(['endAt'])
    })

    it.each([0, -1, 1.5, '12'])('should reject the invalid excludeEventId %j', (excludeEventId) => {
      expect(issuePaths({ ...valid, excludeEventId })).toEqual(['excludeEventId'])
    })

    it.each(['UTC', 'Europe/Paris', 'America/Argentina/Buenos_Aires'])('should accept the IANA timezone %j', (timezone) => {
      expect(issuePaths({ ...valid, timezone })).toEqual([])
    })

    it.each(['', 'Mars/Olympus', '+02:00', `Europe/${'a'.repeat(64)}`])('should reject the invalid timezone %j', (timezone) => {
      expect(issuePaths({ ...valid, timezone })).toContain('timezone')
    })
  })

  describe('listCalendarEventsSchema', () => {
    const from = '2026-03-01T00:00:00Z'

    it('should accept a valid window and parse dates', () => {
      const result = listCalendarEventsSchema.safeParse({ from, to: '2026-04-01T00:00:00Z' })
      expect(result.success).toBe(true)
      expect(result.data).toEqual({ from: new Date(from), to: new Date('2026-04-01T00:00:00Z') })
    })

    it('should keep the exact instants of the window (no millisecond truncation)', () => {
      const result = listCalendarEventsSchema.safeParse({ from: '2026-03-01T00:00:00.100Z', to: '2026-03-01T00:00:00.900Z' })
      expect(result.success).toBe(true)
      expect(result.data!.from.getTime()).toBe(new Date('2026-03-01T00:00:00.100Z').getTime())
      expect(result.data!.to.getTime()).toBe(new Date('2026-03-01T00:00:00.900Z').getTime())
    })

    it('should accept dates with offsets', () => {
      expect(listCalendarEventsSchema.safeParse({ from: '2026-03-01T00:00:00-03:00', to: '2026-03-08T00:00:00+01:00' }).success).toBe(true)
    })

    it('should accept a window of exactly 180 days', () => {
      const to = new Date(new Date(from).getTime() + 180 * 24 * 60 * 60 * 1000).toISOString()
      expect(listCalendarEventsSchema.safeParse({ from, to }).success).toBe(true)
    })

    it('should reject a window larger than 180 days', () => {
      const to = new Date(new Date(from).getTime() + 180 * 24 * 60 * 60 * 1000 + 1).toISOString()
      const result = listCalendarEventsSchema.safeParse({ from, to })
      expect(result.success).toBe(false)
      expect(result.error!.issues[0].message).toContain('180')
    })

    it('should reject to equal to from', () => {
      expect(listCalendarEventsSchema.safeParse({ from, to: from }).success).toBe(false)
    })

    it('should reject to before from', () => {
      const result = listCalendarEventsSchema.safeParse({ from: '2026-03-10T00:00:00Z', to: '2026-03-01T00:00:00Z' })
      expect(result.success).toBe(false)
      expect(result.error!.issues.map((i) => i.path.join('.'))).toEqual(['to'])
    })

    it('should reject dates without offset', () => {
      expect(listCalendarEventsSchema.safeParse({ from: '2026-03-01T00:00:00', to: '2026-03-08T00:00:00Z' }).success).toBe(false)
      expect(listCalendarEventsSchema.safeParse({ from, to: '2026-03-08T00:00:00' }).success).toBe(false)
    })

    it('should reject missing from or to', () => {
      expect(listCalendarEventsSchema.safeParse({ from }).success).toBe(false)
      expect(listCalendarEventsSchema.safeParse({ to: '2026-03-08T00:00:00Z' }).success).toBe(false)
    })
  })

  describe('calendarId', () => {
    const timed = { title: 'Meeting', startAt: '2026-03-10T09:00:00Z', endAt: '2026-03-10T10:00:00Z' }

    it.each([3, null])('should accept calendarId %j on create and update', (calendarId) => {
      expect(createCalendarEventSchema.safeParse({ ...timed, calendarId }).data).toMatchObject({ calendarId })
      expect(updateCalendarEventSchema.safeParse({ title: 'x', calendarId }).data).toEqual({ title: 'x', calendarId })
    })

    it.each([0, -1, 1.5, '3', 'personal'])('should reject the invalid calendarId %j', (calendarId) => {
      expect(createCalendarEventSchema.safeParse({ ...timed, calendarId }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ title: 'x', calendarId }).success).toBe(false)
    })

    it('should reject an update carrying only calendarId (an event cannot be moved)', () => {
      expect(updateCalendarEventSchema.safeParse({ calendarId: 3 }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ calendarId: null, ignoreConflicts: true }).success).toBe(false)
    })
  })

  describe('calendarIds of the listing', () => {
    const window = { from: '2026-03-01T00:00:00Z', to: '2026-04-01T00:00:00Z' }

    it.each([
      ['3', [3]],
      ['personal', ['personal']],
      ['personal,3,5', ['personal', 3, 5]],
      [' personal , 3 ', ['personal', 3]]
    ])('should parse %j', (calendarIds, expected) => {
      expect(listCalendarEventsSchema.safeParse({ ...window, calendarIds }).data!.calendarIds).toEqual(expected)
    })

    it.each(['', ',', '3,', '0', '-1', '1.5', 'cal:3', 'Personal', 'abc', '99999999999999999999', Array(101).fill('1').join(',')])(
      'should reject %j',
      (calendarIds) => {
        expect(listCalendarEventsSchema.safeParse({ ...window, calendarIds }).success).toBe(false)
      }
    )

    it('should reject a repeated query parameter', () => {
      expect(listCalendarEventsSchema.safeParse({ ...window, calendarIds: ['1', '2'] }).success).toBe(false)
    })
  })
})

describe('destination and timezone of the conflicts', () => {
  const slot = { startAt: '2026-03-10T09:00:00Z', endAt: '2026-03-10T10:00:00Z' }

  it('should accept a destination calendar or none', () => {
    for (const calendarId of [undefined, null, 3]) {
      expect(calendarConflictsSchema.safeParse({ ...slot, calendarId }).success).toBe(true)
    }
    for (const calendarId of [0, -1, 1.5, '3', 'personal']) {
      expect(calendarConflictsSchema.safeParse({ ...slot, calendarId }).success).toBe(false)
    }
  })

  it('should accept an IANA timezone on the writes, which is not a change by itself', () => {
    const create = { title: 'T', ...slot }
    expect(createCalendarEventSchema.safeParse({ ...create, timezone: 'America/Sao_Paulo' }).success).toBe(true)
    expect(updateCalendarEventSchema.safeParse({ title: 'T', timezone: 'Asia/Tokyo' }).success).toBe(true)
    expect(updateCalendarEventSchema.safeParse({ timezone: 'Asia/Tokyo' }).success).toBe(false)
    for (const timezone of ['Mars/Olympus', '+02:00']) {
      expect(createCalendarEventSchema.safeParse({ ...create, timezone }).success).toBe(false)
      expect(updateCalendarEventSchema.safeParse({ title: 'T', timezone }).success).toBe(false)
    }
  })
})

describe('notifyMembers', () => {
  const create = { title: 'T', startAt: '2026-03-10T09:00:00Z', endAt: '2026-03-10T10:00:00Z' }

  it('should be an optional boolean of the writes, which is not a change by itself', () => {
    expect(createCalendarEventSchema.parse(create)).not.toHaveProperty('notifyMembers')
    expect(createCalendarEventSchema.parse({ ...create, notifyMembers: false }).notifyMembers).toBe(false)
    expect(updateCalendarEventSchema.parse({ title: 'T', notifyMembers: true }).notifyMembers).toBe(true)
    expect(updateCalendarEventSchema.safeParse({ notifyMembers: true }).success).toBe(false)
    expect(createCalendarEventSchema.safeParse({ ...create, notifyMembers: 'true' }).success).toBe(false)
  })

  it('should be read from the query string of a deletion', () => {
    expect(deleteCalendarEventQuerySchema.parse({})).toEqual({})
    expect(deleteCalendarEventQuerySchema.parse({ notifyMembers: 'false' })).toEqual({ notifyMembers: false })
    expect(deleteCalendarEventQuerySchema.safeParse({ notifyMembers: 'yes' }).success).toBe(false)
  })
})
