import { Component, computed, inject } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideCircleAlert,
  LucideDynamicIcon,
  LucidePlus,
  LucideRotateCw,
  LucideTriangleAlert
} from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe, L10nTranslationService } from 'angular-l10n'
import { TooltipModule } from 'ngx-bootstrap/tooltip'
import { map } from 'rxjs'
import { AutoResizeDirective } from '../../../common/directives/auto-resize.directive'
import { LayoutService } from '../../../layout/layout.service'
import { NavbarSearchService } from '../../../layout/navbar/services/navbar-search.service'
import {
  CALENDAR_ICON,
  CALENDAR_MAX_LIST_RESULTS,
  CALENDAR_PATH,
  CALENDAR_PERSONAL_ID,
  CALENDAR_TITLE,
  CALENDAR_VIEW_MODE
} from '../calendar.constants'
import type { CalendarDayKey } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { CalendarStateService } from '../services/calendar-state.service'
import { capitalizeFirst, dayKeyOfLocalDate, formatMonthYear } from '../utils/calendar-date.utils'
import { filterCalendarEvents, resolveIntlLocale } from '../utils/calendar-view.utils'
import { CalendarListViewComponent } from './calendar-list-view.component'
import { CalendarMonthViewComponent } from './calendar-month-view.component'
import { CalendarDayEventsDialogComponent } from './dialogs/calendar-day-events-dialog.component'
import { CalendarEventDeleteDialogComponent } from './dialogs/calendar-event-delete-dialog.component'
import { CalendarEventDialogComponent } from './dialogs/calendar-event-dialog.component'

@Component({
  selector: 'app-calendar',
  imports: [
    AutoResizeDirective,
    CalendarListViewComponent,
    CalendarMonthViewComponent,
    L10nTranslateDirective,
    L10nTranslatePipe,
    LucideDynamicIcon,
    TooltipModule
  ],
  templateUrl: './calendar.component.html'
})
export class CalendarComponent {
  protected readonly state = inject(CalendarStateService)
  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly viewModes = CALENDAR_VIEW_MODE
  protected readonly maxListResults = CALENDAR_MAX_LIST_RESULTS
  protected readonly icons = {
    LucideChevronLeft,
    LucideChevronRight,
    LucideCircleAlert,
    LucidePlus,
    LucideRotateCw,
    LucideTriangleAlert
  }

  private readonly layout = inject(LayoutService)
  private readonly navbarSearch = inject(NavbarSearchService)
  private readonly translation = inject(L10nTranslationService)
  private readonly language = toSignal(this.translation.onChange().pipe(map((l) => l.language)), {
    initialValue: this.locale.language
  })

  protected readonly canCreate = computed(() => {
    const calendars = this.state.calendars()
    const personal = calendars.find((c) => c.id === CALENDAR_PERSONAL_ID) ?? calendars[0]
    return personal?.canCreate === true
  })

  protected readonly periodTitle = computed(() => {
    const intlLocale = resolveIntlLocale(this.language())
    return capitalizeFirst(formatMonthYear(this.state.anchorDate(), intlLocale), intlLocale)
  })

  protected readonly hasActiveFilter = computed(() => this.navbarSearch.viewFilter().trim().length > 0)

  protected readonly filteredEvents = computed(() => filterCalendarEvents(this.state.events(), this.navbarSearch.viewFilter()))

  constructor() {
    this.layout.setBreadcrumbIcon(CALENDAR_ICON)
    this.layout.setBreadcrumbNav({ url: `/${CALENDAR_PATH.BASE}/${CALENDAR_TITLE}`, translating: true, sameLink: true })
    // The state outlives the screen: load again what is missing (e.g. a request that failed)
    this.state.ensureLoaded()
  }

  openCreateDialog(day: CalendarDayKey | null = null) {
    if (!this.canCreate()) return
    this.layout.openDialog(CalendarEventDialogComponent, 'md', {
      initialState: { day: day ?? this.defaultNewEventDay(), event: null }
    })
  }

  openEditDialog(event: CalendarEventModel) {
    if (!event.canEdit) return
    this.layout.openDialog(CalendarEventDialogComponent, 'md', {
      initialState: { event }
    })
  }

  openDeleteDialog(event: CalendarEventModel) {
    if (!event.canDelete) return
    this.layout.openDialog(CalendarEventDeleteDialogComponent, 'sm', {
      initialState: { event }
    })
  }

  openDayEventsDialog(day: CalendarDayKey) {
    this.layout.openDialog(CalendarDayEventsDialogComponent, 'md', {
      initialState: { day, canCreate: this.canCreate() }
    })
  }

  /* `null` (today, next full hour) while the current month is displayed, otherwise the 1st of the displayed month */
  private defaultNewEventDay(): CalendarDayKey | null {
    const anchor = this.state.anchorDate()
    const now = new Date()
    if (anchor.getFullYear() === now.getFullYear() && anchor.getMonth() === now.getMonth()) return null
    return dayKeyOfLocalDate(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
  }
}
