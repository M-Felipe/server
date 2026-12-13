import { computed, inject, type Signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { L10nTranslationService } from 'angular-l10n'
import { map } from 'rxjs'
import type { CalendarSource } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'

// How an event is shown, according to the calendar it belongs to
export interface CalendarEventAppearance {
  color: string
  // A masked event has no title: the translated "Busy" stands for it
  title: string
  // null while a single calendar is displayed: naming it would be noise
  sourceName: string | null
}

export type CalendarEventAppearanceOf = (event: CalendarEventModel) => CalendarEventAppearance

export const getSourceColor = (source: CalendarSource): string => source.preferences.colorOverride ?? source.color

// Calendars the user can add an event to, hidden ones included (personal first, as listed by the state)
export const getCreatableSources = (sources: readonly CalendarSource[]): CalendarSource[] => sources.filter((source) => source.canCreate)

// Preselected calendar of a new event: the first displayed one (the personal one when possible), else the first hidden one
export const getDefaultSource = (sources: readonly CalendarSource[]): CalendarSource | undefined => {
  const creatable = getCreatableSources(sources)
  return creatable.find((source) => source.preferences.visibleInOverlay) ?? creatable[0]
}

export function buildEventAppearance(sources: readonly CalendarSource[], labels: { busy: string; personal: string }): CalendarEventAppearanceOf {
  const sourcesById = new Map(sources.map((source) => [source.calendarId, source]))
  const showName = sources.filter((source) => source.preferences.visibleInOverlay).length > 1
  return (event) => {
    const source = sourcesById.get(event.calendarId)
    const name = event.calendarId === null ? labels.personal : (source?.name ?? event.calendarName)
    return {
      // The color of the event is the one of the calendar: only the sources know the override of the user
      color: source ? getSourceColor(source) : event.calendarColor,
      title: event.masked ? labels.busy : event.title,
      sourceName: showName ? name : null
    }
  }
}

/* To be called from an injection context: follows the calendars and the language */
export function injectEventAppearance(sources: () => readonly CalendarSource[]): Signal<CalendarEventAppearanceOf> {
  const translation = inject(L10nTranslationService)
  const language = toSignal(translation.onChange().pipe(map((l) => l.language)))
  return computed(() => {
    language()
    return buildEventAppearance(sources(), {
      busy: translation.translate('calendar_busy'),
      personal: translation.translate('calendar_source_personal')
    })
  })
}
