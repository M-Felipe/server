import { HttpErrorResponse } from '@angular/common/http'
import { Component, EventEmitter, inject, Input, OnInit, Output, signal } from '@angular/core'
import { LucideCalendarX, LucideDynamicIcon } from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe } from 'angular-l10n'
import { escapeUTF8 } from 'entities/escape'
import { BsModalRef } from 'ngx-bootstrap/modal'
import { LayoutService } from '../../../../layout/layout.service'
import type { CalendarEventModel } from '../../models/calendar-event.model'
import { CalendarStateService } from '../../services/calendar-state.service'
import { formatEventPeriod } from './calendar-event-dialog.utils'

@Component({
  selector: 'app-calendar-event-delete-dialog',
  imports: [LucideDynamicIcon, L10nTranslateDirective, L10nTranslatePipe],
  templateUrl: 'calendar-event-delete-dialog.component.html'
})
export class CalendarEventDeleteDialogComponent implements OnInit {
  @Input({ required: true }) event: CalendarEventModel
  // Emitted once the event no longer exists (deleted, or already gone), after this dialog is closed
  @Output() deleted = new EventEmitter<void>()
  protected readonly submitted = signal(false)
  protected readonly icons = { LucideCalendarX }
  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected period = ''
  /*
    Collaborative calendars only: the personal one has no members. A checked box notifies every member.
    Untouched, nothing is sent and the server notifies the members who asked for it.
  */
  protected readonly notifyMembers = signal<boolean | undefined>(undefined)
  // This dialog's own modal: it may no longer be the topmost one (or be already closed) when the request completes
  private readonly modalRef = inject(BsModalRef, { optional: true })
  private readonly layout = inject(LayoutService)
  private readonly state = inject(CalendarStateService)

  ngOnInit() {
    // `Intl` rejects an empty language (locale not resolved yet): fall back to the browser default
    this.period = formatEventPeriod(this.event, this.locale.language || undefined)
  }

  onSubmit() {
    if (this.submitted()) return
    this.submitted.set(true)
    const notifyMembers = this.event.calendarId === null ? undefined : this.notifyMembers()
    this.state.deleteEvent(this.event.id, notifyMembers).subscribe({
      next: () => {
        this.layout.sendNotification('success', 'calendar_event_deleted', this.event.title)
        this.onClose()
        this.deleted.emit()
      },
      error: (e: HttpErrorResponse) => {
        if (e?.status === 404) {
          // Already deleted elsewhere: the listing is stale
          this.layout.sendNotification('error', 'calendar_event_not_found', this.event.title)
          this.state.refresh()
          this.onClose()
          this.deleted.emit()
          return
        }
        this.submitted.set(false)
        // With an error object the toast body is rendered as HTML: the title is user content
        this.layout.sendNotification('error', 'calendar_error_delete', escapeUTF8(this.event.title), e)
      }
    })
  }

  onClose() {
    this.layout.closeDialog(null, this.modalRef?.id)
  }
}
