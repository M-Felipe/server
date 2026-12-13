import { HttpErrorResponse } from '@angular/common/http'
import { Component, computed, DestroyRef, inject, Input, OnInit, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { AbstractControl, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { LucideCalendarPlus, LucideCalendarCog, LucideDynamicIcon } from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe } from 'angular-l10n'
import { escapeUTF8 } from 'entities/escape'
import { BsDatepickerModule } from 'ngx-bootstrap/datepicker'
import { BsModalRef } from 'ngx-bootstrap/modal'
import { catchError, Observable, of } from 'rxjs'
import { AutofocusDirective } from '../../../../common/directives/auto-focus.directive'
import { LayoutService } from '../../../../layout/layout.service'
import {
  CALENDAR_BUSY_STATUS,
  CALENDAR_CONFLICT_BLOCKED,
  CALENDAR_CONFLICT_POLICY,
  CALENDAR_CONFLICT_WARNING,
  CALENDAR_LIMITS,
  CALENDAR_MAX_SHOWN_CONFLICTS
} from '../../calendar.constants'
import type {
  CalendarBusyStatus,
  CalendarConflict,
  CalendarConflictResponse,
  CalendarDayKey,
  ConflictCheckPayload,
  ConflictCheckResponse,
  UpdateCalendarEventPayload
} from '../../interfaces/calendar.interface'
import { CalendarEventModel } from '../../models/calendar-event.model'
import { CalendarService } from '../../services/calendar.service'
import { CalendarStateService } from '../../services/calendar-state.service'
import {
  CALENDAR_RANGE_ERROR,
  calendarDescriptionValidator,
  calendarLocationValidator,
  calendarMeetingUrlValidator,
  calendarRangeValidator,
  calendarTitleValidator
} from '../../utils/calendar-validators.utils'
import { getCreatableSources, getDefaultSource, getSourceColor } from '../../utils/calendar-source.utils'
import { CalendarEventDeleteDialogComponent } from './calendar-event-delete-dialog.component'
import {
  allDayEndBeforeMidnight,
  buildConflictCheckPayload,
  buildCreatePayload,
  buildInitialFormValue,
  buildUpdatePayload,
  type CalendarEventFormValue,
  defaultBusyStatus,
  formatEventPeriod,
  isSlotChanged,
  needsConflictCheck,
  toRangeInput,
  withConflictOverride
} from './calendar-event-dialog.utils'

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

type EventForm = FormGroup<{
  calendarId: FormControl<number | null>
  title: FormControl<string>
  allDay: FormControl<boolean>
  busyStatus: FormControl<CalendarBusyStatus>
  startDate: FormControl<Date | null>
  startTime: FormControl<string>
  endDate: FormControl<Date | null>
  endTime: FormControl<string>
  location: FormControl<string>
  meetingUrl: FormControl<string>
  description: FormControl<string>
}>

// How a calendar is named and marked in the dialog
interface CalendarTag {
  // null for the personal calendar: the template translates its name
  name: string | null
  color: string
  // Its conflicts cannot be overridden
  blocking: boolean
}

interface ConflictItem {
  id: number
  calendar: CalendarTag
  title: string
  allDay: boolean
  period: string
}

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
  // create mode: optional `HH:mm` start time preselected (e.g. the clicked week slot)
  @Input() time: string | null = null
  // create mode: all-day event on `day` (e.g. the clicked all-day row of the week)
  @Input() allDay = false
  protected readonly layout = inject(LayoutService)
  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly limits = CALENDAR_LIMITS
  protected readonly busyStatus = CALENDAR_BUSY_STATUS
  protected readonly icons = { LucideCalendarPlus, LucideCalendarCog }
  protected readonly dateConfig = {
    dateInputFormat: 'DD/MM/YYYY',
    containerClass: 'theme-dark-blue',
    returnFocusToInput: true,
    showWeekNumbers: false
  }
  protected readonly submitting = signal(false)
  // Calendars offered to a new event
  protected readonly creatableSources = computed(() => getCreatableSources(this.state.calendars()))
  protected readonly sourceColor = getSourceColor
  // At least one field differs from the initial snapshot (edit mode)
  protected readonly hasChanges = signal(false)
  // Overlapping events to acknowledge: while some are listed, the next submit overrides them
  protected readonly conflicts = signal<ConflictItem[]>([])
  protected readonly hiddenConflicts = signal(0)
  // The slot is refused by a `block` calendar: the listed conflicts cannot be overridden
  protected readonly blocked = signal(false)
  // Names of the calendars refusing it, empty when they cannot be told
  protected readonly blockedBy = signal('')
  protected form: EventForm
  // Not part of the form: it is not stored with the event, so changing it alone is nothing to save
  protected readonly notifyMembers = new FormControl<boolean>(false, { nonNullable: true })
  // Form value the listed conflicts belong to
  private conflictValue: CalendarEventFormValue | null = null
  private initial: CalendarEventFormValue
  // End date moved by the all-day switch, to be restored when it is switched off again
  private shiftedEnd: { from: Date; to: Date } | null = null
  // This dialog's own modal: it may no longer be the topmost one (or be already closed) when a request completes
  private readonly modalRef = inject(BsModalRef, { optional: true })
  private readonly state = inject(CalendarStateService)
  private readonly calendarService = inject(CalendarService)
  private readonly destroyRef = inject(DestroyRef)

  ngOnInit() {
    const calendarId = getDefaultSource(this.state.calendars())?.calendarId ?? null
    this.initial = buildInitialFormValue(this.event, this.day, new Date(), this.time, this.allDay, calendarId)
    this.form = new FormGroup(
      {
        calendarId: new FormControl<number | null>(this.initial.calendarId),
        title: new FormControl<string>(this.initial.title, calendarTitleValidator),
        allDay: new FormControl<boolean>(this.initial.allDay),
        busyStatus: new FormControl<CalendarBusyStatus>(this.initial.busyStatus),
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
      this.syncBusyStatus(allDay)
    })
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.updateHasChanges()
      this.dropOutdatedConflicts()
    })
    this.form.controls.calendarId.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((id) => this.syncNotifyMembers(id))
    this.syncNotifyMembers(this.initial.calendarId)
    this.updateHasChanges()
  }

  // The personal calendar has no members
  get isCollaborative(): boolean {
    return this.form.controls.calendarId.value !== null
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
    return !this.submitting() && !this.blocked() && this.form.valid && (this.isEdit ? this.hasChanges() : this.hasTargetCalendar())
  }

  protected describeCalendar(calendarId: number | null, fallback: { calendarName: string; calendarColor: string }): CalendarTag {
    const source = this.state.calendars().find((s) => s.calendarId === calendarId)
    return {
      name: calendarId === null ? null : (source?.name ?? fallback.calendarName),
      color: source ? getSourceColor(source) : fallback.calendarColor,
      blocking: source?.conflictPolicy === CALENDAR_CONFLICT_POLICY.BLOCK
    }
  }

  protected get selectedSource() {
    return this.creatableSources().find((source) => source.calendarId === this.form.controls.calendarId.value)
  }

  onBusyChange(event: Event) {
    const { busyStatus } = this.form.controls
    busyStatus.setValue((event.target as HTMLInputElement).checked ? CALENDAR_BUSY_STATUS.BUSY : CALENDAR_BUSY_STATUS.FREE)
    busyStatus.markAsDirty()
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
    if (this.conflicts().length) {
      this.save(value, true)
      return
    }
    const check = needsConflictCheck(this.initial, value, this.isEdit) ? buildConflictCheckPayload(value, this.event?.id) : null
    if (check) {
      this.checkConflicts(value, check)
    } else {
      this.save(value, false)
    }
  }

  private checkConflicts(value: CalendarEventFormValue, payload: ConflictCheckPayload) {
    this.submitting.set(true)
    this.calendarService
      .getConflicts(payload)
      .pipe(
        // The check is only a preview: the server checks the write again and answers 409
        catchError(() => of<ConflictCheckResponse>({ blocking: false, conflicts: [] })),
        // Closing the dialog cancels the save
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ blocking, conflicts }) => {
        this.submitting.set(false)
        // The answer is about a slot the user has left meanwhile: the next submit checks the new one
        if (isSlotChanged(value, this.form.getRawValue() as CalendarEventFormValue)) return
        if (blocking || conflicts.length) {
          this.showConflicts(value, conflicts, blocking)
        } else {
          this.save(value, false)
        }
      })
  }

  private save(value: CalendarEventFormValue, ignoreConflicts: boolean) {
    let request: Observable<CalendarEventModel>
    if (this.event) {
      const payload = buildUpdatePayload(this.initial, value)
      if (!payload) return
      request = this.state.updateEvent(this.event.id, this.withNotifyMembers(withConflictOverride(payload, ignoreConflicts)))
    } else {
      const payload = buildCreatePayload(value)
      if (!payload) return
      request = this.state.createEvent(this.withNotifyMembers(withConflictOverride(payload, ignoreConflicts)))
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
        const conflict = e?.status === 409 ? (e.error as CalendarConflictResponse | null) : null
        const blocking = conflict?.code === CALENDAR_CONFLICT_BLOCKED
        if (blocking || (conflict?.code === CALENDAR_CONFLICT_WARNING && conflict.conflicts?.length)) {
          if (!isSlotChanged(value, this.form.getRawValue() as CalendarEventFormValue)) {
            this.showConflicts(value, conflict.conflicts ?? [], blocking)
          }
          return
        }
        // With an error object the toast body is rendered as HTML: the title is user content
        this.layout.sendNotification('error', this.event ? 'calendar_error_update' : 'calendar_error_create', escapeUTF8(title), e)
      }
    })
  }

  private syncNotifyMembers(calendarId: number | null) {
    // The choice of the user follows them from a calendar to another
    if (this.notifyMembers.dirty) return
    const source = this.state.calendars().find((s) => s.calendarId === calendarId)
    this.notifyMembers.setValue(calendarId !== null && !!source?.preferences.notifyOnEvents)
  }

  /*
    A checked box notifies every member, as it says. Left out, the server notifies the members who asked for it:
    `false` would silence them, so it is only sent when the user unchecked the box.
  */
  private withNotifyMembers<T extends UpdateCalendarEventPayload>(payload: T): T {
    const { value, dirty } = this.notifyMembers
    if (!this.isCollaborative || (!value && !dirty)) return payload
    return { ...payload, notifyMembers: value }
  }

  private showConflicts(value: CalendarEventFormValue, conflicts: CalendarConflict[], blocking: boolean) {
    const items = conflicts.map((conflict) => this.toConflictItem(conflict))
    const blockingNames = blocking ? items.filter((item) => item.calendar.blocking).map((item) => item.calendar.name) : []
    this.conflictValue = value
    this.blocked.set(blocking)
    this.blockedBy.set([...new Set(blockingNames)].join(', '))
    this.hiddenConflicts.set(Math.max(items.length - CALENDAR_MAX_SHOWN_CONFLICTS, 0))
    this.conflicts.set(items.slice(0, CALENDAR_MAX_SHOWN_CONFLICTS))
  }

  private dropOutdatedConflicts() {
    if (!this.conflictValue || !isSlotChanged(this.conflictValue, this.form.getRawValue() as CalendarEventFormValue)) return
    this.conflictValue = null
    this.blocked.set(false)
    this.blockedBy.set('')
    this.conflicts.set([])
    this.hiddenConflicts.set(0)
  }

  private toConflictItem(conflict: CalendarConflict): ConflictItem {
    const { id, startAt, endAt, allDay } = conflict
    // Masked conflicts have no title: the template shows "Busy" instead
    const title = conflict.masked ? '' : (conflict.title ?? '')
    // The model reads the period like the listed events do (all-day bounds are UTC dates, exclusive end)
    const period = new CalendarEventModel({
      id,
      calendarId: conflict.calendarId,
      calendarName: conflict.calendarName,
      calendarColor: conflict.calendarColor,
      role: null,
      title,
      startAt,
      endAt,
      allDay,
      busyStatus: CALENDAR_BUSY_STATUS.BUSY,
      description: null,
      location: null,
      meetingUrl: null,
      createdAt: startAt,
      modifiedAt: null,
      scope: 'personal',
      canEdit: false,
      canDelete: false
    })
    // `Intl` rejects an empty language (locale not resolved yet): fall back to the browser default
    const calendar = this.describeCalendar(conflict.calendarId, conflict)
    return { id, calendar, title, allDay, period: formatEventPeriod(period, this.locale.language || undefined) }
  }

  // The server refuses a calendar the user cannot write to; a guest has no personal calendar (null)
  private hasTargetCalendar(): boolean {
    return !!this.selectedSource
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

  // Each mode has its default availability; back to the initial mode, the initial one is restored (as the server does)
  private syncBusyStatus(allDay: boolean) {
    this.form.controls.busyStatus.setValue(allDay === this.initial.allDay ? this.initial.busyStatus : defaultBusyStatus(allDay))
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
