import { HttpErrorResponse } from '@angular/common/http'
import { Component, DestroyRef, ElementRef, inject, Input, OnInit, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { LucideCalendarCog, LucideCalendarPlus, LucideDynamicIcon, LucideSettings, LucideUsersRound, LucideX } from '@lucide/angular'
import { L10N_LOCALE, L10nLocale, L10nTranslateDirective, L10nTranslatePipe } from 'angular-l10n'
import { escapeUTF8 } from 'entities/escape'
import { BsModalRef } from 'ngx-bootstrap/modal'
import { TabsModule } from 'ngx-bootstrap/tabs'
import { Observable } from 'rxjs'
import { AutofocusDirective } from '../../../../common/directives/auto-focus.directive'
import { LayoutService } from '../../../../layout/layout.service'
import { StoreService } from '../../../../store/store.service'
import { UserSearchComponent } from '../../../users/components/utils/user-search.component'
import type { MemberModel } from '../../../users/models/member.model'
import { userAvatarUrl } from '../../../users/user.functions'
import { UserService } from '../../../users/user.service'
import {
  CALENDAR_COLOR_SWATCHES,
  CALENDAR_CONFLICT_POLICY,
  CALENDAR_DESCRIPTION_MAX_LENGTH,
  CALENDAR_MAX_DISABLED_DAYS,
  CALENDAR_NAME_MAX_LENGTH,
  CALENDAR_ROLE,
  CALENDAR_ROLE_LABEL_KEYS,
  CALENDAR_TIMEZONE_DEFAULT
} from '../../calendar.constants'
import type { CalendarCollaborativeSource, CalendarConflictPolicy, CalendarDetailsDto, CalendarRole } from '../../interfaces/calendar.interface'
import { CalendarStateService } from '../../services/calendar-state.service'
import {
  buildCreateCalendarPayload,
  buildUpdateCalendarPayload,
  calendarErrorKey,
  type CalendarMemberDraft,
  type CalendarSettingsValue,
  hasManager,
  listTimeZones,
  ownerToDraft,
  rolesOf,
  searchResultToDraft,
  toMemberDraft
} from '../../utils/calendar-manage.utils'
import { calendarTitleValidator } from '../../utils/calendar-validators.utils'

type SettingsForm = FormGroup<{ [K in keyof CalendarSettingsValue]: FormControl<CalendarSettingsValue[K]> }>

/*
  Management of a collaborative calendar:
  - without `source`: creation (calendar access and calendar administration permissions)
  - `source` managed by the user: edition of its settings and members, leave, deletion
  - other `source`: leave only, without reading the calendar (refused to a free/busy member)
*/
@Component({
  selector: 'app-calendar-manage-dialog',
  imports: [AutofocusDirective, L10nTranslateDirective, L10nTranslatePipe, LucideDynamicIcon, ReactiveFormsModule, TabsModule, UserSearchComponent],
  templateUrl: 'calendar-manage-dialog.component.html'
})
export class CalendarManageDialogComponent implements OnInit {
  @Input() source: CalendarCollaborativeSource | null = null

  protected readonly locale = inject<L10nLocale>(L10N_LOCALE)
  protected readonly icons = { LucideCalendarCog, LucideCalendarPlus, LucideSettings, LucideUsersRound, LucideX }
  protected readonly policies = CALENDAR_CONFLICT_POLICY
  protected readonly roleLabelKeys = CALENDAR_ROLE_LABEL_KEYS
  protected readonly nameMaxLength = CALENDAR_NAME_MAX_LENGTH
  protected readonly descriptionMaxLength = CALENDAR_DESCRIPTION_MAX_LENGTH
  protected readonly retentionDays = CALENDAR_MAX_DISABLED_DAYS
  protected readonly rolesOf = rolesOf
  protected readonly avatarUrl = userAvatarUrl

  protected readonly loading = signal(false)
  protected readonly loadError = signal<string | null>(null)
  // The settings can be edited: at once when creating, once the calendar is read otherwise
  protected readonly ready = signal(false)
  protected readonly members = signal<CalendarMemberDraft[]>([])
  // Feeds the search component, emptied after each pick
  protected readonly picked = signal<MemberModel[]>([])
  protected readonly confirm = signal<'delete' | 'leave' | null>(null)
  protected readonly deleteNow = signal(false)
  protected readonly submitting = signal(false)
  protected readonly error = signal<string | null>(null)
  protected form: SettingsForm
  protected swatches: readonly { value: string; labelKey: string }[] = CALENDAR_COLOR_SWATCHES
  protected timeZones: string[] = []

  private readonly details = signal<CalendarDetailsDto | null>(null)
  private initial: CalendarSettingsValue
  private initialMembers: CalendarMemberDraft[] = []
  // This dialog's own modal: it may no longer be the topmost one (or be already closed) when a request completes
  private readonly modalRef = inject(BsModalRef, { optional: true })
  private readonly layout = inject(LayoutService)
  private readonly state = inject(CalendarStateService)
  private readonly userService = inject(UserService)
  private readonly user = inject(StoreService).user()
  private readonly destroyRef = inject(DestroyRef)
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef)

  get isCreate(): boolean {
    return !this.source
  }

  get isLeaveOnly(): boolean {
    return !!this.source && !this.source.isManager
  }

  get isAdmin(): boolean {
    return this.user.isAdmin
  }

  ngOnInit() {
    if (this.isCreate) {
      this.initialize(this.emptyValue(), [ownerToDraft(this.user)])
    } else if (this.isLeaveOnly) {
      this.confirm.set('leave')
    } else {
      this.load()
    }
  }

  load() {
    this.loading.set(true)
    this.loadError.set(null)
    this.state
      .getCalendar(this.source.calendarId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (calendar) => {
          this.loading.set(false)
          this.details.set(calendar)
          const { name, description, color, timezone, conflictPolicy, enabled } = calendar
          this.initialize({ name, description: description ?? '', color, timezone, conflictPolicy, enabled }, calendar.members.map(toMemberDraft))
        },
        error: (e: HttpErrorResponse) => {
          this.loading.set(false)
          this.loadError.set(calendarErrorKey(e, 'calendar_error_calendar_load'))
          // Deleted or no longer shared: the list of calendars is stale
          if (e?.status === 404 || e?.status === 403) this.state.refresh()
        }
      })
  }

  /* Disabling is useless on a disabled calendar: only an administrator can still delete it */
  canDelete(): boolean {
    const calendar = this.details()
    return !!calendar && (calendar.enabled || this.isAdmin)
  }

  /* A direct member of an enabled calendar, who is not its only manager */
  canLeave(): boolean {
    const calendar = this.details()
    if (!calendar?.enabled) return false
    const own = calendar.members.find((member) => member.userId === this.user.id)
    if (!own) return false
    return (
      own.role !== CALENDAR_ROLE.MANAGER ||
      calendar.members.some((member) => member.userId !== null && member.userId !== this.user.id && member.role === CALENDAR_ROLE.MANAGER)
    )
  }

  // A disabled calendar can only be deleted for good
  isDeleteNowForced(): boolean {
    return this.details()?.enabled === false
  }

  managerMissing(): boolean {
    return this.ready() && !hasManager(this.members())
  }

  canSubmit(): boolean {
    if (!this.ready() || this.submitting() || this.form.invalid || !hasManager(this.members())) return false
    return this.isCreate || this.updatePayload() !== null
  }

  searchMembers = (search: string): Observable<MemberModel[]> => {
    const members = this.members()
    return this.userService.searchMembers({
      search,
      ignoreUserIds: members.flatMap((member) => (member.userId === null ? [] : [member.userId])),
      ignoreGroupIds: members.flatMap((member) => (member.groupId === null ? [] : [member.groupId]))
    })
  }

  addMember(results: MemberModel[]) {
    const [result] = results
    if (!result) return
    // A new empty list each time, so that the search component drops what was picked
    this.picked.set(results)
    this.picked.set([])
    const member = searchResultToDraft(result)
    if (this.members().some((m) => m.key === member.key)) {
      this.error.set('calendar_error_duplicate_member')
      return
    }
    this.error.set(null)
    this.members.update((members) => [member, ...members])
  }

  setRole(member: CalendarMemberDraft, domEvent: Event) {
    const role = Number((domEvent.target as HTMLSelectElement).value) as CalendarRole
    if (!rolesOf(member).includes(role)) return
    this.error.set(null)
    this.members.update((members) => members.map((m) => (m.key === member.key ? { ...m, role } : m)))
  }

  removeMember(member: CalendarMemberDraft) {
    const index = this.members().findIndex((m) => m.key === member.key)
    this.error.set(null)
    this.members.update((members) => members.filter((m) => m.key !== member.key))
    // The focused button is gone: go to the next row, or back to the search
    const next = this.members()[Math.min(index, this.members().length - 1)]
    this.focusLater(next ? `[data-member="${next.key}"] [data-remove]` : '.calendar-manage__search input')
  }

  askConfirmation(action: 'delete' | 'leave') {
    this.error.set(null)
    this.deleteNow.set(action === 'delete' && this.isDeleteNowForced())
    this.confirm.set(action)
  }

  onCancel() {
    const action = this.confirm()
    if (!action || this.isLeaveOnly) {
      this.onClose()
      return
    }
    this.error.set(null)
    this.confirm.set(null)
    this.focusLater(`[data-action="${action}"]`)
  }

  onClose() {
    this.layout.closeDialog(null, this.modalRef?.id)
  }

  onSubmit() {
    if (this.confirm() || !this.canSubmit()) return
    if (this.isCreate) {
      const payload = buildCreateCalendarPayload(this.form.getRawValue() as CalendarSettingsValue, this.members())
      this.run(this.state.createCalendar(payload), 'calendar_created', payload.name, 'calendar_error_calendar_save')
    } else {
      const name = this.form.controls.name.value.trim()
      this.run(this.state.updateCalendar(this.source.calendarId, this.updatePayload()), 'calendar_updated', name, 'calendar_error_calendar_save')
    }
  }

  onConfirm() {
    if (this.submitting()) return
    const { calendarId, name } = this.source
    if (this.confirm() === 'leave') {
      this.run(this.state.leaveCalendar(calendarId), 'calendar_left', name, 'calendar_error_calendar_leave')
      return
    }
    const deleteNow = this.isAdmin && this.deleteNow()
    // Without `deleteNow` a disabled calendar would be left as it is
    if (!deleteNow && this.isDeleteNowForced()) return
    const success = deleteNow ? 'calendar_deleted' : 'calendar_disabled_done'
    this.run(this.state.deleteCalendar(calendarId, deleteNow), success, name, 'calendar_error_calendar_delete')
  }

  private run(request$: Observable<unknown>, successKey: string, name: string, errorKey: string) {
    this.submitting.set(true)
    this.error.set(null)
    // Not tied to the dialog: the calendars are reloaded even if it is closed meanwhile
    request$.subscribe({
      next: () => {
        this.layout.sendNotification('success', successKey, name)
        this.onClose()
      },
      error: (e: HttpErrorResponse) => {
        this.submitting.set(false)
        const key = calendarErrorKey(e, errorKey)
        if (e?.status === 404 && !this.isCreate) {
          // Deleted or no longer shared: nothing to manage anymore
          this.layout.sendNotification('error', key, escapeUTF8(name))
          this.state.refresh()
          this.onClose()
          return
        }
        // Leaving is refused this way to someone who is a member through a group only
        this.error.set(this.confirm() === 'leave' && key === 'calendar_error_invalid_member' ? 'calendar_error_leave_group' : key)
      }
    })
  }

  private updatePayload() {
    return buildUpdateCalendarPayload(this.initial, this.form.getRawValue() as CalendarSettingsValue, this.initialMembers, this.members())
  }

  private emptyValue(): CalendarSettingsValue {
    return {
      name: '',
      description: '',
      color: CALENDAR_COLOR_SWATCHES[0].value,
      timezone: CALENDAR_TIMEZONE_DEFAULT,
      conflictPolicy: CALENDAR_CONFLICT_POLICY.WARN,
      enabled: true
    }
  }

  private initialize(value: CalendarSettingsValue, members: CalendarMemberDraft[]) {
    this.initial = value
    this.initialMembers = members
    this.members.set(members)
    this.timeZones = listTimeZones(value.timezone)
    // A color set through the API stays selected
    const color = value.color.toLowerCase()
    this.swatches = CALENDAR_COLOR_SWATCHES.some((swatch) => swatch.value === color)
      ? CALENDAR_COLOR_SWATCHES
      : [{ value: value.color, labelKey: 'calendar_color_current' }, ...CALENDAR_COLOR_SWATCHES]
    this.form = new FormGroup({
      name: new FormControl<string>(value.name, calendarTitleValidator),
      description: new FormControl<string>(value.description, Validators.maxLength(CALENDAR_DESCRIPTION_MAX_LENGTH)),
      color: new FormControl<string>(value.color),
      timezone: new FormControl<string>(value.timezone),
      conflictPolicy: new FormControl<CalendarConflictPolicy>(value.conflictPolicy),
      enabled: new FormControl<boolean>(value.enabled)
    })
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.error.set(null))
    this.ready.set(true)
  }

  private focusLater(selector: string) {
    setTimeout(() => this.hostRef.nativeElement.querySelector<HTMLElement>(selector)?.focus())
  }
}
