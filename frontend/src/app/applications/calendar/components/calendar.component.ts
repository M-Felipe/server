import { HttpErrorResponse } from '@angular/common/http'
import { Component, computed, DestroyRef, inject, signal } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router } from '@angular/router'
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideCircleAlert,
  LucideDynamicIcon,
  LucidePanelLeft,
  LucidePlus,
  LucideRotateCw,
  LucideTriangleAlert
} from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe, L10nTranslationService } from 'angular-l10n'
import { TooltipModule } from 'ngx-bootstrap/tooltip'
import { catchError, filter, map, Observable, of, switchMap, tap } from 'rxjs'
import { AutoResizeDirective } from '../../../common/directives/auto-resize.directive'
import { LayoutService } from '../../../layout/layout.service'
import { NavbarSearchService } from '../../../layout/navbar/services/navbar-search.service'
import {
  CALENDAR_COMPACT_QUERY,
  CALENDAR_ICON,
  CALENDAR_MAX_LIST_RESULTS,
  CALENDAR_PATH,
  CALENDAR_STORAGE_KEY,
  CALENDAR_TITLE,
  CALENDAR_VIEW_MODE
} from '../calendar.constants'
import type { CalendarDayKey, CalendarSlotSelection, CalendarSource } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { CalendarService } from '../services/calendar.service'
import { CalendarStateService } from '../services/calendar-state.service'
import {
  capitalizeFirst,
  dayKeyOfLocalDate,
  dayKeyToLocalDate,
  formatMonthYear,
  formatWeekRange,
  getVisibleRange
} from '../utils/calendar-date.utils'
import { type CalendarDeepLink, parseCalendarDeepLink } from '../utils/calendar-deep-link.utils'
import { getCreatableSources } from '../utils/calendar-source.utils'
import { filterCalendarEvents, resolveIntlLocale } from '../utils/calendar-view.utils'
import { CalendarListViewComponent } from './calendar-list-view.component'
import { CalendarMonthViewComponent } from './calendar-month-view.component'
import { CalendarSourcesPanelComponent } from './calendar-sources-panel.component'
import { CalendarWeekViewComponent } from './calendar-week-view.component'
import { CalendarDayEventsDialogComponent } from './dialogs/calendar-day-events-dialog.component'
import { CalendarEventDeleteDialogComponent } from './dialogs/calendar-event-delete-dialog.component'
import { CalendarEventDialogComponent } from './dialogs/calendar-event-dialog.component'
import { CalendarManageDialogComponent } from './dialogs/calendar-manage-dialog.component'
import { CalendarSourcesDialogComponent } from './dialogs/calendar-sources-dialog.component'

@Component({
  selector: 'app-calendar',
  imports: [
    AutoResizeDirective,
    CalendarListViewComponent,
    CalendarMonthViewComponent,
    CalendarSourcesPanelComponent,
    CalendarWeekViewComponent,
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
    LucidePanelLeft,
    LucidePlus,
    LucideRotateCw,
    LucideTriangleAlert
  }

  private readonly layout = inject(LayoutService)
  private readonly navbarSearch = inject(NavbarSearchService)
  private readonly calendarService = inject(CalendarService)
  private readonly route = inject(ActivatedRoute)
  private readonly router = inject(Router)
  private readonly translation = inject(L10nTranslationService)
  private readonly language = toSignal(this.translation.onChange().pipe(map((l) => l.language)), {
    initialValue: this.locale.language
  })

  private readonly compactMedia = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(CALENDAR_COMPACT_QUERY) : null
  protected readonly isCompact = signal(this.compactMedia?.matches ?? false)
  // Side column of wide screens, open unless the user collapsed it
  protected readonly panelOpen = signal(this.readPanelOpen())

  // Any calendar the user can write to, even hidden: the event dialog lets them pick it
  protected readonly canCreate = computed(() => getCreatableSources(this.state.calendars()).length > 0)

  protected readonly periodTitle = computed(() => {
    const intlLocale = resolveIntlLocale(this.language())
    const formatted =
      this.state.viewMode() === CALENDAR_VIEW_MODE.WEEK
        ? formatWeekRange(this.state.anchorDate(), intlLocale)
        : formatMonthYear(this.state.anchorDate(), intlLocale)
    return capitalizeFirst(formatted, intlLocale)
  })

  protected readonly previousNavKey = computed(() =>
    this.state.viewMode() === CALENDAR_VIEW_MODE.WEEK ? 'calendar_previous_week' : 'calendar_previous_month'
  )

  protected readonly nextNavKey = computed(() => (this.state.viewMode() === CALENDAR_VIEW_MODE.WEEK ? 'calendar_next_week' : 'calendar_next_month'))

  protected readonly hasActiveFilter = computed(() => this.navbarSearch.viewFilter().trim().length > 0)

  protected readonly filteredEvents = computed(() => filterCalendarEvents(this.state.events(), this.navbarSearch.viewFilter()))

  constructor() {
    this.layout.setBreadcrumbIcon(CALENDAR_ICON)
    this.layout.setBreadcrumbNav({ url: `/${CALENDAR_PATH.BASE}/${CALENDAR_TITLE}`, translating: true, sameLink: true })
    // The state outlives the screen: load again what is missing (e.g. a request that failed)
    this.state.ensureLoaded()
    // Links of the notifications (bell and e-mail), also followed while the screen is already displayed
    this.route.queryParamMap
      .pipe(
        map(parseCalendarDeepLink),
        // `null` once the parameters are cleared: the link being followed must not be cancelled by that
        filter((link) => link !== null),
        switchMap((link) => this.followLink(link)),
        takeUntilDestroyed()
      )
      .subscribe((event) => {
        this.clearLink()
        if (event) this.openEvent(event)
      })

    if (this.compactMedia) {
      const listener = (event: MediaQueryListEvent) => this.isCompact.set(event.matches)
      this.compactMedia.addEventListener('change', listener)
      inject(DestroyRef).onDestroy(() => this.compactMedia.removeEventListener('change', listener))
    }
  }

  /* A dialog on narrow screens, the side column otherwise */
  toggleSourcesPanel() {
    if (this.isCompact()) {
      this.layout.openDialog(CalendarSourcesDialogComponent, 'sm', {
        initialState: {
          createCalendar: () => this.onNewCalendar(),
          manageCalendar: (source: CalendarSource) => this.onManageCalendar(source)
        }
      })
      return
    }
    this.panelOpen.update((open) => !open)
    try {
      localStorage.setItem(CALENDAR_STORAGE_KEY.SOURCES_PANEL, this.panelOpen() ? 'open' : 'closed')
    } catch {
      // storage unavailable (private mode, quota): the preference is simply not persisted
    }
  }

  onNewCalendar() {
    this.layout.openDialog(CalendarManageDialogComponent, 'lg')
  }

  // Settings for a manager, leave for the other members
  onManageCalendar(source: CalendarSource) {
    if (source.scope !== 'collaborative') return
    this.layout.openDialog(CalendarManageDialogComponent, 'lg', { initialState: { source } })
  }

  openCreateDialog(day: CalendarDayKey | null = null, time: string | null = null, allDay = false) {
    if (!this.canCreate()) return
    const initialState: Partial<CalendarEventDialogComponent> = {
      day: day ?? this.defaultNewEventDay(),
      event: null
    }
    if (time) initialState.time = time
    if (allDay) initialState.allDay = true
    this.layout.openDialog(CalendarEventDialogComponent, 'md', { initialState })
  }

  openSlotCreateDialog(slot: CalendarSlotSelection) {
    this.openCreateDialog(slot.day, slot.time, slot.allDay)
  }

  // Edition when allowed, otherwise the event is only shown
  openEvent(event: CalendarEventModel) {
    if (event.canEdit) {
      this.openEditDialog(event)
    } else if (!event.masked) {
      this.openReadOnlyDialog(event)
    }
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

  // The day dialog limited to the linked event: it offers no action the user does not have
  private openReadOnlyDialog(event: CalendarEventModel) {
    this.layout.openDialog(CalendarDayEventsDialogComponent, 'md', {
      initialState: { day: event.startDayKey, events: [event] }
    })
  }

  /* Shows the period and the calendar of a link; emits its event, `null` when there is none to open */
  private followLink({ calendarId, eventId, date }: CalendarDeepLink): Observable<CalendarEventModel | null> {
    if (date) this.state.setAnchor(dayKeyToLocalDate(date))
    // What was loaded may predate the notification: new membership, new or deleted event
    return this.state.refreshAndWaitSources().pipe(
      switchMap(() => (eventId === undefined ? of(null) : this.findLinkedEvent(eventId))),
      tap((event) => {
        if (event) this.state.setAnchor(event.allDay ? dayKeyToLocalDate(event.startDayKey) : event.startAt)
        const target = event ? event.calendarId : calendarId
        if (target !== undefined) this.showCalendar(target)
      })
    )
  }

  private findLinkedEvent(id: number): Observable<CalendarEventModel | null> {
    return this.calendarService.getEvent(id).pipe(
      catchError((e: HttpErrorResponse) => {
        this.layout.sendNotification('error', CALENDAR_TITLE, e.status === 404 ? 'calendar_event_not_found' : 'calendar_error_load')
        return of(null)
      })
    )
  }

  // `null`: the personal calendar
  private showCalendar(calendarId: number | null) {
    const source = this.state.calendars().find((s) => s.calendarId === calendarId)
    // A disabled calendar has no event to show, and its preferences cannot be changed
    if (!source || source.preferences.visibleInOverlay || (source.scope === 'collaborative' && !source.enabled)) return
    this.state.toggleSource(source.id, true).subscribe({
      error: () => this.layout.sendNotification('error', CALENDAR_TITLE, 'calendar_preference_error')
    })
  }

  // So that a reload does not follow the link again
  private clearLink() {
    this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: { calendarId: null, eventId: null, date: null },
        queryParamsHandling: 'merge',
        replaceUrl: true
      })
      .catch(console.error)
  }

  private readPanelOpen(): boolean {
    try {
      return localStorage.getItem(CALENDAR_STORAGE_KEY.SOURCES_PANEL) !== 'closed'
    } catch {
      return true
    }
  }

  /* `null` (today, next full hour) while the current period is displayed, otherwise the 1st day of the displayed period */
  private defaultNewEventDay(): CalendarDayKey | null {
    const anchor = this.state.anchorDate()
    const now = new Date()
    if (this.state.viewMode() === CALENDAR_VIEW_MODE.WEEK) {
      const { start, end } = getVisibleRange(CALENDAR_VIEW_MODE.WEEK, anchor)
      return now >= start && now < end ? null : dayKeyOfLocalDate(start)
    }
    if (anchor.getFullYear() === now.getFullYear() && anchor.getMonth() === now.getMonth()) return null
    return dayKeyOfLocalDate(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
  }
}
