import { LANG_SUPPORTED } from '@sync-in-server/backend/src/common/i18n'
import { describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'

// Keys without the `calendar_` prefix used by the calendar screens (the key is the English text)
const PLAIN_KEYS = [
  'Actions',
  'Calendar',
  'Cancel',
  'Close',
  'Date',
  'Delete',
  'Description',
  'List',
  'Location',
  'Month',
  'Refresh',
  'Retry',
  'Save',
  'Today',
  'Week'
]

const calendarKeys = Object.keys(en).filter((key) => key.startsWith('calendar_'))
const requiredKeys = [...calendarKeys, ...PLAIN_KEYS]

// `fallback` is disabled: a key missing from a locale is displayed raw, so every locale must define all of them
describe('calendar translations', () => {
  it('should define the calendar keys and the plain keys in English', () => {
    expect(calendarKeys.length).toBeGreaterThanOrEqual(129)
    expect(PLAIN_KEYS.filter((key) => !(key in en))).toEqual([])
  })

  it.each([...LANG_SUPPORTED])('should define every calendar key in %s', async (language) => {
    const module = await import(`../../../i18n/${language}.json`)
    const translations: Record<string, string> = module.default ?? module
    expect(requiredKeys.filter((key) => !translations[key])).toEqual([])
  })
})
