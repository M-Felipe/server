import type { CalendarBusyStatus, CalendarScope } from '../constants/calendar.js'

export interface CalendarSource {
  id: 'personal'
  scope: CalendarScope
  name: string
  canCreate: boolean
  isManager: boolean
}

export interface CalendarEventProps {
  id: number
  title: string
  description: string | null
  startAt: Date
  endAt: Date
  allDay: boolean
  busyStatus: CalendarBusyStatus
  location: string | null
  meetingUrl: string | null
  createdAt: Date
  modifiedAt: Date | null
  scope: CalendarScope
  canEdit: boolean
  canDelete: boolean
}

export interface CalendarConflict {
  id: number
  title: string
  startAt: Date
  endAt: Date
  allDay: boolean
}

export interface CalendarConflicts {
  conflicts: CalendarConflict[]
}
