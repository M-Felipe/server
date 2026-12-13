import { Component, computed, ElementRef, inject, input, output, signal } from '@angular/core'
import { LucideDynamicIcon, LucideLogOut, LucidePlus, LucideSettings, LucideTriangleAlert } from '@lucide/angular'
import { USER_PERMISSION } from '@sync-in-server/backend/src/applications/users/constants/user'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe } from 'angular-l10n'
import { escapeUTF8 } from 'entities'
import { LayoutService } from '../../../layout/layout.service'
import { UserService } from '../../users/user.service'
import { CALENDAR_COLOR_SWATCHES, CALENDAR_ROLE_LABEL_KEYS } from '../calendar.constants'
import type { CalendarPreferenceFields, CalendarSource, CalendarSourceKey } from '../interfaces/calendar.interface'
import { CalendarStateService } from '../services/calendar-state.service'
import { getSourceColor } from '../utils/calendar-source.utils'

interface CalendarSourceGroup {
  id: string
  // null: the personal calendar is a single row which names itself
  labelKey: string | null
  sources: CalendarSource[]
}

// Keeps the ids and radio group names apart when the panel is rendered more than once
let panelCount = 0

@Component({
  selector: 'app-calendar-sources-panel',
  imports: [LucideDynamicIcon, L10nTranslateDirective, L10nTranslatePipe],
  templateUrl: './calendar-sources-panel.component.html'
})
export class CalendarSourcesPanelComponent {
  // false inside the dialog, whose header already names the list
  readonly showTitle = input(true)

  readonly createCalendar = output<void>()
  readonly manageCalendar = output<CalendarSource>()

  protected readonly state = inject(CalendarStateService)
  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly icons = { LucideLogOut, LucidePlus, LucideSettings, LucideTriangleAlert }
  protected readonly swatches = CALENDAR_COLOR_SWATCHES
  protected readonly roleLabelKeys = CALENDAR_ROLE_LABEL_KEYS
  protected readonly colorOf = getSourceColor
  protected readonly idPrefix = `calendar-source-${++panelCount}`
  // The calendar whose color palette is open
  protected readonly paletteKey = signal<CalendarSourceKey | null>(null)

  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef)
  private readonly layout = inject(LayoutService)
  protected readonly canCreateCalendar = inject(UserService).userHavePermission(USER_PERMISSION.CALENDAR_ADMIN)

  protected readonly groups = computed<CalendarSourceGroup[]>(() => {
    const calendars = this.state.calendars()
    return [
      { id: 'personal', labelKey: null, sources: calendars.filter((source) => source.scope === 'personal') },
      { id: 'collaborative', labelKey: 'calendar_collaborative', sources: calendars.filter((source) => source.scope === 'collaborative') }
    ].filter((group) => group.sources.length)
  })

  // Only an administrator gets the disabled calendars, whose preferences cannot be changed
  protected isDisabled(source: CalendarSource): boolean {
    return source.scope === 'collaborative' && !source.enabled
  }

  protected isChosenColor(source: CalendarSource, color: string): boolean {
    return source.preferences.colorOverride?.toLowerCase() === color
  }

  protected toggle(source: CalendarSource, domEvent: Event) {
    this.save(source, { visibleInOverlay: (domEvent.target as HTMLInputElement).checked })
  }

  protected togglePalette(source: CalendarSource) {
    this.paletteKey.update((key) => (key === source.id ? null : source.id))
  }

  protected chooseColor(source: CalendarSource, color: string) {
    this.save(source, { colorOverride: color })
  }

  protected resetColor(source: CalendarSource, domEvent: Event) {
    this.save(source, { colorOverride: null })
    this.closePalette(domEvent)
  }

  /* Escape or reset: the focus goes back to the button of the calendar. A dialog around the panel stays open */
  protected closePalette(domEvent: Event) {
    domEvent.stopPropagation()
    const key = this.paletteKey()
    if (!key) return
    this.paletteKey.set(null)
    this.hostRef.nativeElement.querySelector<HTMLElement>(`[data-color-toggle="${key}"]`)?.focus()
  }

  private save(source: CalendarSource, changes: Partial<CalendarPreferenceFields>) {
    // The state applies the change at once and rolls it back on failure: only the failure has to be told
    this.state.setPreference(source.id, changes).subscribe({
      error: (e) => this.layout.sendNotification('error', 'calendar_preference_error', escapeUTF8(source.name), e)
    })
  }
}
