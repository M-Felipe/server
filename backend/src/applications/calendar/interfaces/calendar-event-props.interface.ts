import type { CalendarScope } from '../constants/calendar.js'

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
  location: string | null
  meetingUrl: string | null
  createdAt: Date
  modifiedAt: Date | null
  scope: CalendarScope
  canEdit: boolean
  canDelete: boolean
}
