import { Component, computed, inject, input, output } from '@angular/core'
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
import { TooltipModule } from 'ngx-bootstrap/tooltip'
import { map } from 'rxjs'
import { LayoutService } from '../../../layout/layout.service'
import type { CalendarSource } from '../interfaces/calendar.interface'
import type { CalendarEventModel } from '../models/calendar-event.model'
import { injectEventAppearance } from '../utils/calendar-source.utils'
import { buildMonthDayGroups, type CalendarListDayGroup, resolveIntlLocale } from '../utils/calendar-view.utils'

@Component({
  selector: 'app-calendar-list-view',
  imports: [LucideDynamicIcon, L10nTranslateDirective, L10nTranslatePipe, TooltipModule],
  templateUrl: './calendar-list-view.component.html'
})
export class CalendarListViewComponent {
  readonly anchorDate = input.required<Date>()
  readonly events = input.required<readonly CalendarEventModel[]>()
  readonly canCreate = input(false)
  readonly sources = input<readonly CalendarSource[]>([])
  readonly hasActiveFilter = input(false)
  // The events of the month may still be on their way: an empty listing is not conclusive yet
  readonly loading = input(false)

  readonly createClick = output<void>()
  readonly editClick = output<CalendarEventModel>()
  readonly deleteClick = output<CalendarEventModel>()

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

  protected readonly appearance = injectEventAppearance(() => this.sources())

  private readonly layout = inject(LayoutService)
  private readonly translation = inject(L10nTranslationService)
  private readonly language = toSignal(this.translation.onChange().pipe(map((l) => l.language)), {
    initialValue: this.locale.language
  })

  protected readonly groups = computed<CalendarListDayGroup[]>(() =>
    buildMonthDayGroups(this.anchorDate(), this.events(), resolveIntlLocale(this.language()))
  )

  onCardClick(event: CalendarEventModel) {
    // A free/busy slot has nothing more to show
    if (event.masked) return
    this.editClick.emit(event)
  }

  onEdit(domEvent: MouseEvent, event: CalendarEventModel) {
    domEvent.stopPropagation()
    if (!event.canEdit) return
    this.editClick.emit(event)
  }

  onDelete(domEvent: MouseEvent, event: CalendarEventModel) {
    domEvent.stopPropagation()
    if (!event.canDelete) return
    this.deleteClick.emit(event)
  }

  onOpenMeeting(domEvent: MouseEvent, url: string | null) {
    domEvent.stopPropagation()
    domEvent.preventDefault()
    if (url) this.layout.openUrl(url)
  }
}
