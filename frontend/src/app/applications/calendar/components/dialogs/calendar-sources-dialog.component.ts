import { Component, inject, Input } from '@angular/core'
import { LucideCalendar, LucideDynamicIcon } from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe } from 'angular-l10n'
import { LayoutService } from '../../../../layout/layout.service'
import type { CalendarSource } from '../../interfaces/calendar.interface'
import { CalendarSourcesPanelComponent } from '../calendar-sources-panel.component'

/* The "My calendars" panel on narrow screens, where there is no room for a side column */
@Component({
  selector: 'app-calendar-sources-dialog',
  imports: [CalendarSourcesPanelComponent, LucideDynamicIcon, L10nTranslateDirective, L10nTranslatePipe],
  templateUrl: 'calendar-sources-dialog.component.html'
})
export class CalendarSourcesDialogComponent {
  @Input() createCalendar: () => void = () => undefined
  @Input() manageCalendar: (source: CalendarSource) => void = () => undefined

  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly icons = { LucideCalendar }
  private readonly layout = inject(LayoutService)

  onClose() {
    this.layout.closeDialog()
  }
}
