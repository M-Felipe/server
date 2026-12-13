import { updateCalendarPreferenceSchema } from './calendar-preference.dto.js'

describe('updateCalendarPreferenceSchema', () => {
  const parse = (value: unknown) => updateCalendarPreferenceSchema.safeParse(value)

  it.each(['personal', 'cal:1', 'cal:4500'])('should accept the source %s', (sourceKey) => {
    expect(parse({ sourceKey, visibleInOverlay: false }).success).toBe(true)
  })

  it.each(['', 'Personal', 'cal:', 'cal:0', 'cal:01', 'cal:-1', 'cal:1.5', 'cal:abc', '3', 'personal ', 'cal:1234567890123456', 3, undefined])(
    'should reject the source %s',
    (sourceKey) => {
      expect(parse({ sourceKey, visibleInOverlay: false }).success).toBe(false)
    }
  )

  it('should accept a color or null, and keep only the provided fields', () => {
    expect(parse({ sourceKey: 'cal:1', colorOverride: '#AbC123' }).data).toEqual({ sourceKey: 'cal:1', colorOverride: '#AbC123' })
    expect(parse({ sourceKey: 'personal', colorOverride: null }).data).toEqual({ sourceKey: 'personal', colorOverride: null })
  })

  it.each(['red', '#fff', '#12345g', '123456', ''])('should reject the color %s', (colorOverride) => {
    expect(parse({ sourceKey: 'personal', colorOverride }).success).toBe(false)
  })

  it.each(['visibleInOverlay', 'includeInConflictCheck', 'notifyOnEvents'])('should only accept a boolean for %s', (field) => {
    expect(parse({ sourceKey: 'personal', [field]: true }).success).toBe(true)
    for (const value of ['true', 1, null]) {
      expect(parse({ sourceKey: 'personal', [field]: value }).success).toBe(false)
    }
  })

  it('should require at least one preference', () => {
    expect(parse({ sourceKey: 'personal' }).success).toBe(false)
    expect(parse({ sourceKey: 'personal', unknown: true }).success).toBe(false)
  })
})
