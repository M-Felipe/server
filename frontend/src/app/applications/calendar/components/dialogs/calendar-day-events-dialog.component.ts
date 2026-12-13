import { Component, computed, inject, Input, OnInit, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  LucideCalendar,
  LucideDynamicIcon,
  LucideExternalLink,
  LucideLock,
  LucideMapPin,
  LucidePencil,
  LucidePlus,
  LucideTrash2,
  LucideVideo
} from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe, L10nTranslationService } from 'angular-l10n'
import { map } from 'rxjs'
import { LayoutService } from '../../../../layout/layout.service'
import { NavbarSearchService } from '../../../../layout/navbar/services/navbar-search.service'
import type { CalendarDayKey } from '../../interfaces/calendar.interface'
import type { CalendarEventModel } from '../../models/calendar-event.model'
import { CalendarStateService } from '../../services/calendar-state.service'
import { capitalizeFirst, dayKeyToLocalDate, formatDayLong } from '../../utils/calendar-date.utils'
import { injectEventAppearance } from '../../utils/calendar-source.utils'
import {
  buildDayEventDisplay,
  type CalendarDayEventDisplay,
  filterCalendarEvents,
  resolveIntlLocale,
  sortEventsForDay
} from '../../utils/calendar-view.utils'
import { CalendarEventDeleteDialogComponent } from './calendar-event-delete-dialog.component'
import { CalendarEventDialogComponent } from './calendar-event-dialog.component'

@Component({
  selector: 'app-calendar-day-events-dialog',
  imports: [LucideDynamicIcon, L10nTranslateDirective, L10nTranslatePipe],
  templateUrl: 'calendar-day-events-dialog.component.html'
})
export class CalendarDayEventsDialogComponent implements OnInit {
  @Input({ required: true }) day: CalendarDayKey
  @Input() canCreate = false
  @Input() events: CalendarEventModel[] | null = null

  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly icons = {
    LucideCalendar,
    LucideExternalLink,
    LucideLock,
    LucideMapPin,
    LucidePencil,
    LucidePlus,
    LucideTrash2,
    LucideVideo
  }

  private readonly layout = inject(LayoutService)
  private readonly state = inject(CalendarStateService)
  protected readonly appearance = injectEventAppearance(() => this.state.calendars())
  private readonly translation = inject(L10nTranslationService)
  private readonly navbarSearch = inject(NavbarSearchService)
  private readonly daySignal = signal<CalendarDayKey | null>(null)
  private readonly eventsInputSignal = signal<CalendarEventModel[] | null>(null)
  private readonly language = toSignal(this.translation.onChange().pipe(map((l) => l.language)), {
    initialValue: this.locale.language
  })

  protected readonly formattedDay = computed(() => {
    const dayKey = this.daySignal()
    if (!dayKey) return ''
    const intlLocale = resolveIntlLocale(this.language())
    return capitalizeFirst(formatDayLong(dayKeyToLocalDate(dayKey), intlLocale), intlLocale)
  })

  protected readonly dayEvents = computed<CalendarDayEventDisplay[]>(() => {
    const dayKey = this.daySignal()
    if (!dayKey) return []
    const intlLocale = resolveIntlLocale(this.language())
    const source = filterCalendarEvents(this.eventsInputSignal() ?? this.state.events(), this.navbarSearch.viewFilter())
    return sortEventsForDay(source.filter((event) => event.spansDay(dayKey))).map((event) => buildDayEventDisplay(event, dayKey, intlLocale))
  })

  protected readonly hasActiveFilter = computed(() => this.navbarSearch.viewFilter().trim().length > 0)

  ngOnInit() {
    this.daySignal.set(this.day)
    this.eventsInputSignal.set(this.events)
  }

  onCreate() {
    if (!this.canCreate || !this.day) return
    this.layout.openDialog(CalendarEventDialogComponent, 'md', {
      initialState: { day: this.day, event: null }
    })
  }

  onSelectEvent(event: CalendarEventModel) {
    if (!event.canEdit) return
    this.layout.openDialog(CalendarEventDialogComponent, 'md', {
      initialState: { event }
    })
  }

  onEdit(domEvent: MouseEvent, event: CalendarEventModel) {
    domEvent.stopPropagation()
    this.onSelectEvent(event)
  }

  onDelete(domEvent: MouseEvent, event: CalendarEventModel) {
    domEvent.stopPropagation()
    if (!event.canDelete) return
    this.layout.openDialog(CalendarEventDeleteDialogComponent, 'sm', {
      initialState: { event }
    })
  }

  onOpenMeeting(domEvent: MouseEvent, url: string | null) {
    domEvent.stopPropagation()
    domEvent.preventDefault()
    if (url) this.layout.openUrl(url)
  }

  onClose() {
    this.layout.closeDialog()
  }
}
