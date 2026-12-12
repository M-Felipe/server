import { HttpErrorResponse } from '@angular/common/http'
import { Component, DestroyRef, inject, Input, OnInit, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { AbstractControl, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { LucideCalendarPlus, LucideCalendarCog, LucideDynamicIcon } from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe } from 'angular-l10n'
import { escapeUTF8 } from 'entities/escape'
import { BsDatepickerModule } from 'ngx-bootstrap/datepicker'
import { BsModalRef } from 'ngx-bootstrap/modal'
import { Observable } from 'rxjs'
import { AutofocusDirective } from '../../../../common/directives/auto-focus.directive'
import { LayoutService } from '../../../../layout/layout.service'
import { CALENDAR_LIMITS } from '../../calendar.constants'
import type { CalendarDayKey } from '../../interfaces/calendar.interface'
import type { CalendarEventModel } from '../../models/calendar-event.model'
import { CalendarStateService } from '../../services/calendar-state.service'
import {
  CALENDAR_RANGE_ERROR,
  calendarDescriptionValidator,
  calendarLocationValidator,
  calendarMeetingUrlValidator,
  calendarRangeValidator,
  calendarTitleValidator
} from '../../utils/calendar-validators.utils'
import { CalendarEventDeleteDialogComponent } from './calendar-event-delete-dialog.component'
import {
  allDayEndBeforeMidnight,
  buildCreatePayload,
  buildInitialFormValue,
  buildUpdatePayload,
  type CalendarEventFormValue,
  toRangeInput
} from './calendar-event-dialog.utils'

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

type EventForm = FormGroup<{
  title: FormControl<string>
  allDay: FormControl<boolean>
  startDate: FormControl<Date | null>
  startTime: FormControl<string>
  endDate: FormControl<Date | null>
  endTime: FormControl<string>
  location: FormControl<string>
  meetingUrl: FormControl<string>
  description: FormControl<string>
}>

@Component({
  selector: 'app-calendar-event-dialog',
  imports: [LucideDynamicIcon, L10nTranslateDirective, L10nTranslatePipe, ReactiveFormsModule, BsDatepickerModule, AutofocusDirective],
  templateUrl: 'calendar-event-dialog.component.html'
})
export class CalendarEventDialogComponent implements OnInit {
  // edit mode when set
  @Input() event: CalendarEventModel | null = null
  // create mode: day preselected (e.g. the clicked cell)
  @Input() day: CalendarDayKey | null = null
  protected readonly layout = inject(LayoutService)
  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly limits = CALENDAR_LIMITS
  protected readonly icons = { LucideCalendarPlus, LucideCalendarCog }
  protected readonly dateConfig = {
    dateInputFormat: 'YYYY-MM-DD',
    containerClass: 'theme-dark-blue',
    returnFocusToInput: true,
    showWeekNumbers: false
  }
  protected readonly submitting = signal(false)
  // At least one field differs from the initial snapshot (edit mode)
  protected readonly hasChanges = signal(false)
  protected form: EventForm
  private initial: CalendarEventFormValue
  // End date moved by the all-day switch, to be restored when it is switched off again
  private shiftedEnd: { from: Date; to: Date } | null = null
  // This dialog's own modal: it may no longer be the topmost one (or be already closed) when a request completes
  private readonly modalRef = inject(BsModalRef, { optional: true })
  private readonly state = inject(CalendarStateService)
  private readonly destroyRef = inject(DestroyRef)

  ngOnInit() {
    this.initial = buildInitialFormValue(this.event, this.day)
    this.form = new FormGroup(
      {
        title: new FormControl<string>(this.initial.title, calendarTitleValidator),
        allDay: new FormControl<boolean>(this.initial.allDay),
        startDate: new FormControl<Date | null>(this.initial.startDate, Validators.required),
        startTime: new FormControl<string>(this.initial.startTime, [Validators.required, Validators.pattern(TIME_PATTERN)]),
        endDate: new FormControl<Date | null>(this.initial.endDate, Validators.required),
        endTime: new FormControl<string>(this.initial.endTime, [Validators.required, Validators.pattern(TIME_PATTERN)]),
        location: new FormControl<string>(this.initial.location, calendarLocationValidator),
        meetingUrl: new FormControl<string>(this.initial.meetingUrl, calendarMeetingUrlValidator),
        description: new FormControl<string>(this.initial.description, calendarDescriptionValidator)
      },
      { validators: calendarRangeValidator((group: AbstractControl) => toRangeInput((group as EventForm).getRawValue())) }
    )
    // The times do not exist for an all-day event: disabled controls neither validate nor block the submit
    this.syncTimeControls(this.initial.allDay, false)
    this.form.controls.allDay.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((allDay) => {
      this.syncEndDate(allDay)
      this.syncTimeControls(allDay, true)
    })
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.updateHasChanges())
    this.updateHasChanges()
  }

  get isEdit(): boolean {
    return !!this.event
  }

  get rangeError(): boolean {
    const { startDate, endDate, startTime, endTime } = this.form.controls
    return this.form.hasError(CALENDAR_RANGE_ERROR) && [startDate, endDate, startTime, endTime].some((control) => control.dirty || control.touched)
  }

  showError(control: AbstractControl): boolean {
    return control.invalid && (control.dirty || control.touched)
  }

  canSubmit(): boolean {
    return !this.submitting() && this.form.valid && (!this.isEdit || this.hasChanges())
  }

  onDelete() {
    if (this.submitting()) return
    const modalRef = this.layout.openDialog(CalendarEventDeleteDialogComponent, 'sm', {
      initialState: { event: this.event }
    })
    modalRef.content.deleted.subscribe(() => this.close())
  }

  onSubmit() {
    if (!this.canSubmit()) return
    const value = this.form.getRawValue() as CalendarEventFormValue
    let request: Observable<CalendarEventModel>
    if (this.event) {
      const payload = buildUpdatePayload(this.initial, value)
      if (!payload) return
      request = this.state.updateEvent(this.event.id, payload)
    } else {
      const payload = buildCreatePayload(value)
      if (!payload) return
      request = this.state.createEvent(payload)
    }
    const title = value.title.trim()
    this.submitting.set(true)
    request.subscribe({
      next: () => {
        this.layout.sendNotification('success', this.event ? 'calendar_event_updated' : 'calendar_event_created', title)
        this.close()
      },
      error: (e: HttpErrorResponse) => {
        this.submitting.set(false)
        if (this.event && e?.status === 404) {
          // The event was deleted elsewhere: nothing to edit anymore, and the listing is stale
          this.layout.sendNotification('error', 'calendar_event_not_found', title)
          this.state.refresh()
          this.close()
          return
        }
        // With an error object the toast body is rendered as HTML: the title is user content
        this.layout.sendNotification('error', this.event ? 'calendar_error_update' : 'calendar_error_create', escapeUTF8(title), e)
      }
    })
  }

  private close() {
    this.layout.closeDialog(null, this.modalRef?.id)
  }

  private updateHasChanges() {
    this.hasChanges.set(this.isEdit && buildUpdatePayload(this.initial, this.form.getRawValue() as CalendarEventFormValue) !== null)
  }

  private syncEndDate(allDay: boolean) {
    const { endDate } = this.form.controls
    if (allDay) {
      const previousDay = allDayEndBeforeMidnight(this.form.getRawValue() as CalendarEventFormValue)
      if (!previousDay) return
      this.shiftedEnd = { from: endDate.value, to: previousDay }
      endDate.setValue(previousDay)
      return
    }
    // Back to a timed event: undo the shift, unless the user picked another end date meanwhile
    if (this.shiftedEnd && endDate.value?.getTime() === this.shiftedEnd.to.getTime()) {
      endDate.setValue(this.shiftedEnd.from)
    }
    this.shiftedEnd = null
  }

  private syncTimeControls(allDay: boolean, emitEvent: boolean) {
    const { startTime, endTime } = this.form.controls
    for (const control of [startTime, endTime]) {
      if (allDay) {
        control.disable({ emitEvent })
      } else {
        control.enable({ emitEvent })
      }
    }
  }
}
