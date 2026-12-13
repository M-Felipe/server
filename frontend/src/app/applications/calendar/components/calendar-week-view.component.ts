import { afterRenderEffect, Component, computed, DestroyRef, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { LucideDynamicIcon, LucideLock } from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe, L10nTranslationService } from 'angular-l10n'
import { map } from 'rxjs'
import { CALENDAR_DAYS_PER_WEEK, CALENDAR_HOURS_PER_DAY, CALENDAR_MINUTES_PER_DAY } from '../calendar.constants'
import type { CalendarDayKey, CalendarSlotSelection, CalendarSource } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { hourToTimeKey } from '../utils/calendar-date.utils'
import { injectEventAppearance } from '../utils/calendar-source.utils'
import {
  buildWeekColumns,
  buildWeekHourSlots,
  CALENDAR_DESKTOP_MAX_CHIPS,
  CALENDAR_MOBILE_MAX_CHIPS,
  type CalendarWeekDayColumn,
  type CalendarWeekHourSlot,
  getWeekInitialScrollHour,
  resolveIntlLocale
} from '../utils/calendar-view.utils'

const DEFAULT_HOUR_ROW_HEIGHT_PX = 48
const NOW_REFRESH_INTERVAL_MS = 60_000

interface FocusedWeekSlot {
  dayKey: CalendarDayKey
  hour: number
}

@Component({
  selector: 'app-calendar-week-view',
  imports: [L10nTranslateDirective, L10nTranslatePipe, LucideDynamicIcon],
  templateUrl: './calendar-week-view.component.html'
})
export class CalendarWeekViewComponent {
  readonly anchorDate = input.required<Date>()
  readonly events = input.required<readonly CalendarEventModel[]>()
  readonly canCreate = input(false)
  readonly sources = input<readonly CalendarSource[]>([])

  readonly slotClick = output<CalendarSlotSelection>()
  readonly eventClick = output<CalendarEventModel>()
  readonly moreClick = output<CalendarDayKey>()

  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly icons = { LucideLock }
  protected readonly appearance = injectEventAppearance(() => this.sources())
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef)
  private readonly destroyRef = inject(DestroyRef)
  private readonly translation = inject(L10nTranslationService)
  private readonly scrollerRef = viewChild<ElementRef<HTMLElement>>('scroller')
  private readonly language = toSignal(this.translation.onChange().pipe(map((l) => l.language)), {
    initialValue: this.locale.language
  })

  private readonly compactMedia = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 767.98px)') : null
  protected readonly isCompact = signal(this.compactMedia?.matches ?? false)
  private readonly now = signal(new Date())
  private readonly manualFocusedSlot = signal<FocusedWeekSlot | null>(null)
  private lastScrolledWeekKey: CalendarDayKey | null = null

  protected readonly maxVisibleAllDay = computed(() => (this.isCompact() ? CALENDAR_MOBILE_MAX_CHIPS : CALENDAR_DESKTOP_MAX_CHIPS))

  protected readonly columns = computed<CalendarWeekDayColumn[]>(() =>
    buildWeekColumns(this.anchorDate(), this.events(), this.maxVisibleAllDay(), resolveIntlLocale(this.language()), this.now())
  )

  protected readonly hourSlots = computed<CalendarWeekHourSlot[]>(() => buildWeekHourSlots(resolveIntlLocale(this.language())))

  protected readonly nowPercent = computed<number>(() => {
    const current = this.now()
    return ((current.getHours() * 60 + current.getMinutes()) / CALENDAR_MINUTES_PER_DAY) * 100
  })

  protected readonly activeFocusedSlot = computed<FocusedWeekSlot>(() => {
    const cols = this.columns()
    const manual = this.manualFocusedSlot()
    if (manual && cols.some((col) => col.cell.dayKey === manual.dayKey)) {
      return manual
    }
    const todayCol = cols.find((col) => col.cell.isToday) ?? cols[0]
    return {
      dayKey: todayCol.cell.dayKey,
      hour: getWeekInitialScrollHour(this.anchorDate(), this.now())
    }
  })

  private readonly weekStartKey = computed<CalendarDayKey | null>(() => this.columns()[0]?.cell.dayKey ?? null)

  constructor() {
    if (this.compactMedia) {
      const listener = (event: MediaQueryListEvent) => this.isCompact.set(event.matches)
      this.compactMedia.addEventListener('change', listener)
      this.destroyRef.onDestroy(() => {
        this.compactMedia?.removeEventListener('change', listener)
      })
    }

    if (typeof window !== 'undefined') {
      const intervalId = window.setInterval(() => this.now.set(new Date()), NOW_REFRESH_INTERVAL_MS)
      this.destroyRef.onDestroy(() => window.clearInterval(intervalId))
    }

    // After render: until the hour rows exist, the browser clamps `scrollTop` to 0
    afterRenderEffect(() => {
      const scroller = this.scrollerRef()?.nativeElement
      const startKey = this.weekStartKey()
      if (!scroller || !startKey || startKey === this.lastScrolledWeekKey) return
      this.lastScrolledWeekKey = startKey
      untracked(() => this.scrollToInitialHour(scroller))
    })
  }

  onAllDayCellClick(dayKey: CalendarDayKey) {
    if (!this.canCreate()) return
    this.slotClick.emit({ day: dayKey, allDay: true })
  }

  onSlotClick(dayKey: CalendarDayKey, hour: number, timeKey: string) {
    this.manualFocusedSlot.set({ dayKey, hour })
    if (!this.canCreate()) return
    this.slotClick.emit({ day: dayKey, time: timeKey })
  }

  onEventClick(domEvent: MouseEvent, event: CalendarEventModel) {
    domEvent.stopPropagation()
    // A free/busy slot has nothing more to show
    if (event.masked) return
    this.eventClick.emit(event)
  }

  onMoreClick(domEvent: MouseEvent, dayKey: CalendarDayKey) {
    domEvent.stopPropagation()
    this.moreClick.emit(dayKey)
  }

  onAllDayCellKeydown(domEvent: KeyboardEvent, dayIndex: number, column: CalendarWeekDayColumn) {
    if (domEvent.target !== domEvent.currentTarget) return

    if (domEvent.key === 'Enter' || domEvent.key === ' ') {
      domEvent.preventDefault()
      if (this.canCreate()) {
        this.slotClick.emit({ day: column.cell.dayKey, allDay: true })
      } else if (column.totalEventCount > 0) {
        this.moreClick.emit(column.cell.dayKey)
      }
      return
    }

    let nextDayIndex: number
    switch (domEvent.key) {
      case 'ArrowLeft':
        nextDayIndex = dayIndex - 1
        break
      case 'ArrowRight':
        nextDayIndex = dayIndex + 1
        break
      case 'ArrowDown':
        domEvent.preventDefault()
        this.focusSlot(dayIndex, 0)
        return
      case 'Home':
        nextDayIndex = 0
        break
      case 'End':
        nextDayIndex = CALENDAR_DAYS_PER_WEEK - 1
        break
      default:
        return
    }

    domEvent.preventDefault()
    if (nextDayIndex < 0 || nextDayIndex >= CALENDAR_DAYS_PER_WEEK) return
    this.focusAllDayCell(nextDayIndex)
  }

  onSlotKeydown(domEvent: KeyboardEvent, dayIndex: number, hour: number, column: CalendarWeekDayColumn) {
    if (domEvent.target !== domEvent.currentTarget) return

    if (domEvent.key === 'Enter' || domEvent.key === ' ') {
      domEvent.preventDefault()
      if (this.canCreate()) {
        this.slotClick.emit({ day: column.cell.dayKey, time: hourToTimeKey(hour) })
      } else if (column.totalEventCount > 0) {
        this.moreClick.emit(column.cell.dayKey)
      }
      return
    }

    let nextDayIndex = dayIndex
    let nextHour = hour
    switch (domEvent.key) {
      case 'ArrowLeft':
        nextDayIndex = dayIndex - 1
        break
      case 'ArrowRight':
        nextDayIndex = dayIndex + 1
        break
      case 'ArrowUp':
        nextHour = hour - 1
        break
      case 'ArrowDown':
        nextHour = hour + 1
        break
      case 'Home':
        nextDayIndex = 0
        break
      case 'End':
        nextDayIndex = CALENDAR_DAYS_PER_WEEK - 1
        break
      default:
        return
    }

    domEvent.preventDefault()
    if (nextDayIndex < 0 || nextDayIndex >= CALENDAR_DAYS_PER_WEEK) return
    if (nextHour >= CALENDAR_HOURS_PER_DAY) return
    // Above 00:00 is the all-day row: its cells are not in the tab order
    if (nextHour < 0) {
      this.focusAllDayCell(nextDayIndex)
      return
    }
    this.focusSlot(nextDayIndex, nextHour)
  }

  private focusAllDayCell(dayIndex: number) {
    const target = this.columns()[dayIndex]
    if (!target) return
    queueMicrotask(() => {
      this.hostRef.nativeElement.querySelector<HTMLElement>(`[data-allday-key="${target.cell.dayKey}"]`)?.focus()
    })
  }

  private focusSlot(dayIndex: number, hour: number) {
    const target = this.columns()[dayIndex]
    if (!target) return
    const timeKey = hourToTimeKey(hour)
    this.manualFocusedSlot.set({ dayKey: target.cell.dayKey, hour })
    queueMicrotask(() => {
      const el = this.hostRef.nativeElement.querySelector<HTMLElement>(`[data-slot-day="${target.cell.dayKey}"][data-slot-time="${timeKey}"]`)
      el?.focus()
    })
  }

  private scrollToInitialHour(scroller: HTMLElement) {
    const targetHour = getWeekInitialScrollHour(this.anchorDate(), new Date())
    const sampleRow = scroller.querySelector<HTMLElement>('.calendar-week__hour-row')
    const rowHeight = sampleRow && sampleRow.offsetHeight > 0 ? sampleRow.offsetHeight : DEFAULT_HOUR_ROW_HEIGHT_PX
    scroller.scrollTop = targetHour * rowHeight
  }
}
