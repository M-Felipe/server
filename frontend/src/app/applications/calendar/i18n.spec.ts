import { LANG_SUPPORTED } from '@sync-in-server/backend/src/common/i18n'
import { describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'

// Keys without the `calendar_` prefix used by the calendar screens and notifications (the key is the English text)
const PLAIN_KEYS = [
  'A new event has been scheduled',
  'Actions',
  'An event has been deleted',
  'An event has been updated',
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
  'This calendar has been deleted',
  'Today',
  'Week',
  'You no longer have access to the calendar',
  'You now have access to the calendar',
  'Your role has been changed on the calendar'
]

const calendarKeys = Object.keys(en).filter((key) => key.startsWith('calendar_'))
const requiredKeys = [...calendarKeys, ...PLAIN_KEYS]

// `fallback` is disabled: a key missing from a locale is displayed raw, so every locale must define all of them
describe('calendar translations', () => {
  it('should define the calendar keys and the plain keys in English', () => {
    expect(calendarKeys.length).toBeGreaterThanOrEqual(130)
    expect(PLAIN_KEYS.filter((key) => !(key in en))).toEqual([])
  })

  it.each([...LANG_SUPPORTED])('should define every calendar key in %s', async (language) => {
    const module = await import(`../../../i18n/${language}.json`)
    const translations: Record<string, string> = module.default ?? module
    expect(requiredKeys.filter((key) => !translations[key])).toEqual([])
  })
})
