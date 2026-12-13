import { Component, computed, ElementRef, inject, input, output, signal } from '@angular/core'
import { LucideDynamicIcon, LucideLogOut, LucidePlus, LucideSettings, LucideSlidersHorizontal, LucideTriangleAlert } from '@lucide/angular'
import { CALENDAR_ROLE } from '@sync-in-server/backend/src/applications/calendar/constants/calendar'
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

// What is unfolded under a calendar
type CalendarSourcePanel = 'color' | 'options'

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
  protected readonly icons = { LucideLogOut, LucidePlus, LucideSettings, LucideSlidersHorizontal, LucideTriangleAlert }
  protected readonly swatches = CALENDAR_COLOR_SWATCHES
  protected readonly roleLabelKeys = CALENDAR_ROLE_LABEL_KEYS
  protected readonly colorOf = getSourceColor
  protected readonly idPrefix = `calendar-source-${++panelCount}`
  // A single one is open: the color palette or the options of a calendar
  protected readonly openPanel = signal<{ key: CalendarSourceKey; panel: CalendarSourcePanel } | null>(null)

  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef)
  private readonly layout = inject(LayoutService)
  private readonly userService = inject(UserService)
  // The API asks for both: managing calendars, and using the calendar application
  protected readonly canCreateCalendar = [USER_PERMISSION.CALENDAR, USER_PERMISSION.CALENDAR_ADMIN].every((permission) =>
    this.userService.userHavePermission(permission)
  )

  protected readonly groups = computed<CalendarSourceGroup[]>(() => {
    const calendars = this.state.calendars()
    return [
      { id: 'personal', labelKey: null, sources: calendars.filter((source) => source.scope === 'personal') },
      { id: 'collaborative', labelKey: 'calendar_collaborative', sources: calendars.filter((source) => source.scope === 'collaborative') }
    ].filter((group) => group.sources.length)
  })

  // Listed to their managers and to administrators, who can enable them again: their preferences cannot be changed
  protected isDisabled(source: CalendarSource): boolean {
    return source.scope === 'collaborative' && !source.enabled
  }

  protected isChosenColor(source: CalendarSource, color: string): boolean {
    return source.preferences.colorOverride?.toLowerCase() === color
  }

  // Neither the personal calendar nor a free/busy member gets event notifications: the choice would have no effect
  protected canBeNotified(source: CalendarSource): boolean {
    return source.scope === 'collaborative' && source.role !== CALENDAR_ROLE.FREE_BUSY
  }

  protected isOpen(source: CalendarSource, panel: CalendarSourcePanel): boolean {
    const open = this.openPanel()
    return open?.key === source.id && open.panel === panel
  }

  protected setOption(source: CalendarSource, option: 'notifyOnEvents' | 'includeInConflictCheck', domEvent: Event) {
    this.save(source, { [option]: (domEvent.target as HTMLInputElement).checked })
  }

  protected toggle(source: CalendarSource, domEvent: Event) {
    this.save(source, { visibleInOverlay: (domEvent.target as HTMLInputElement).checked })
  }

  protected togglePanel(source: CalendarSource, panel: CalendarSourcePanel) {
    this.openPanel.set(this.isOpen(source, panel) ? null : { key: source.id, panel })
  }

  protected chooseColor(source: CalendarSource, color: string) {
    this.save(source, { colorOverride: color })
  }

  protected resetColor(source: CalendarSource, domEvent: Event) {
    this.save(source, { colorOverride: null })
    this.closePanel(domEvent)
  }

  /* Escape or reset: the focus goes back to the button of the calendar. A dialog around the panel stays open */
  protected closePanel(domEvent: Event) {
    domEvent.stopPropagation()
    const open = this.openPanel()
    if (!open) return
    this.openPanel.set(null)
    this.hostRef.nativeElement.querySelector<HTMLElement>(`[data-${open.panel}-toggle="${open.key}"]`)?.focus()
  }

  private save(source: CalendarSource, changes: Partial<CalendarPreferenceFields>) {
    // The state applies the change at once and rolls it back on failure: only the failure has to be told
    this.state.setPreference(source.id, changes).subscribe({
      error: (e) => this.layout.sendNotification('error', 'calendar_preference_error', escapeUTF8(source.name), e)
    })
  }
}
