import { Component, computed, DestroyRef, ElementRef, inject, input, output, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { LucideDynamicIcon, LucideLock } from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslatePipe, L10nTranslationService } from 'angular-l10n'
import { map } from 'rxjs'
import { CALENDAR_DAYS_PER_WEEK, CALENDAR_GRID_DAYS } from '../calendar.constants'
import type { CalendarDayKey, CalendarSource } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { dayKeyOfLocalDate, formatWeekdayShort, getMonthGrid } from '../utils/calendar-date.utils'
import { injectEventAppearance } from '../utils/calendar-source.utils'
import {
  buildMonthWeeks,
  CALENDAR_DESKTOP_MAX_CHIPS,
  CALENDAR_MOBILE_MAX_CHIPS,
  type CalendarMonthCellView,
  resolveIntlLocale
} from '../utils/calendar-view.utils'

@Component({
  selector: 'app-calendar-month-view',
  imports: [L10nTranslatePipe, LucideDynamicIcon],
  templateUrl: './calendar-month-view.component.html'
})
export class CalendarMonthViewComponent {
  readonly anchorDate = input.required<Date>()
  readonly events = input.required<readonly CalendarEventModel[]>()
  readonly canCreate = input(false)
  readonly sources = input<readonly CalendarSource[]>([])

  readonly dayClick = output<CalendarDayKey>()
  readonly eventClick = output<CalendarEventModel>()
  readonly moreClick = output<CalendarDayKey>()

  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly icons = { LucideLock }
  protected readonly appearance = injectEventAppearance(() => this.sources())
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef)
  private readonly destroyRef = inject(DestroyRef)
  private readonly translation = inject(L10nTranslationService)
  private readonly language = toSignal(this.translation.onChange().pipe(map((l) => l.language)), {
    initialValue: this.locale.language
  })

  private readonly compactMedia = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 767.98px)') : null
  protected readonly isCompact = signal(this.compactMedia?.matches ?? false)
  private readonly manualFocusedDayKey = signal<CalendarDayKey | null>(null)

  protected readonly maxVisibleChips = computed(() => (this.isCompact() ? CALENDAR_MOBILE_MAX_CHIPS : CALENDAR_DESKTOP_MAX_CHIPS))

  protected readonly weeks = computed<CalendarMonthCellView[][]>(() =>
    buildMonthWeeks(this.anchorDate(), this.events(), this.maxVisibleChips(), resolveIntlLocale(this.language()))
  )

  protected readonly flatCells = computed<CalendarMonthCellView[]>(() => this.weeks().flat())

  /* Always starts on Sunday (`grid[0]` is guaranteed by `getMonthGrid` to be a Sunday) */
  protected readonly weekdayHeaders = computed<string[]>(() => {
    const intlLocale = resolveIntlLocale(this.language())
    const sundayWeek = getMonthGrid(this.anchorDate()).slice(0, CALENDAR_DAYS_PER_WEEK)
    return sundayWeek.map((cell) => formatWeekdayShort(cell.date, intlLocale))
  })

  protected readonly activeFocusedDayKey = computed<CalendarDayKey>(() => {
    const cells = this.flatCells()
    const manual = this.manualFocusedDayKey()
    if (manual && cells.some((c) => c.cell.dayKey === manual)) {
      return manual
    }
    const todayCell = cells.find((c) => c.cell.isToday)
    if (todayCell) return todayCell.cell.dayKey
    const anchorKey = dayKeyOfLocalDate(this.anchorDate())
    const anchorCell = cells.find((c) => c.cell.dayKey === anchorKey)
    return anchorCell?.cell.dayKey ?? cells[0]?.cell.dayKey
  })

  constructor() {
    if (this.compactMedia) {
      const listener = (event: MediaQueryListEvent) => this.isCompact.set(event.matches)
      this.compactMedia.addEventListener('change', listener)
      this.destroyRef.onDestroy(() => {
        this.compactMedia?.removeEventListener('change', listener)
      })
    }
  }

  onCellClick(dayKey: CalendarDayKey) {
    this.manualFocusedDayKey.set(dayKey)
    if (!this.canCreate()) return
    this.dayClick.emit(dayKey)
  }

  onChipClick(domEvent: MouseEvent, event: CalendarEventModel) {
    domEvent.stopPropagation()
    // A free/busy slot has nothing more to show
    if (event.masked) return
    this.eventClick.emit(event)
  }

  onMoreClick(domEvent: MouseEvent, dayKey: CalendarDayKey) {
    domEvent.stopPropagation()
    this.manualFocusedDayKey.set(dayKey)
    this.moreClick.emit(dayKey)
  }

  onCellKeydown(domEvent: KeyboardEvent, index: number, cellView: CalendarMonthCellView) {
    if (domEvent.target !== domEvent.currentTarget) return

    if (domEvent.key === 'Enter' || domEvent.key === ' ') {
      domEvent.preventDefault()
      if (this.canCreate()) {
        this.dayClick.emit(cellView.cell.dayKey)
      } else if (cellView.allEvents.length > 0) {
        this.moreClick.emit(cellView.cell.dayKey)
      }
      return
    }

    let nextIndex: number
    switch (domEvent.key) {
      case 'ArrowLeft':
        nextIndex = index - 1
        break
      case 'ArrowRight':
        nextIndex = index + 1
        break
      case 'ArrowUp':
        nextIndex = index - CALENDAR_DAYS_PER_WEEK
        break
      case 'ArrowDown':
        nextIndex = index + CALENDAR_DAYS_PER_WEEK
        break
      case 'Home':
        nextIndex = index - (index % CALENDAR_DAYS_PER_WEEK)
        break
      case 'End':
        nextIndex = index - (index % CALENDAR_DAYS_PER_WEEK) + (CALENDAR_DAYS_PER_WEEK - 1)
        break
      default:
        return
    }

    domEvent.preventDefault()
    if (nextIndex < 0 || nextIndex >= CALENDAR_GRID_DAYS) return
    const target = this.flatCells()[nextIndex]
    if (!target) return
    this.manualFocusedDayKey.set(target.cell.dayKey)
    queueMicrotask(() => {
      const el = this.hostRef.nativeElement.querySelector<HTMLElement>(`[data-day-key="${target.cell.dayKey}"]`)
      el?.focus()
    })
  }
}
