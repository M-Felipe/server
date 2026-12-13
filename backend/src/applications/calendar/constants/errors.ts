/* `code` of the errors returned by the collaborative calendars API (also used as message of the DTO rules). */
export const CALENDAR_ERROR = {
  NOT_FOUND: 'not_found',
  FORBIDDEN: 'forbidden',
  NO_MANAGER: 'no_manager',
  SPACE_ALREADY_LINKED: 'space_already_linked',
  INVALID_MEMBER: 'invalid_member',
  DUPLICATE_MEMBER: 'duplicate_member',
  CALENDAR_DISABLED: 'calendar_disabled'
} as const

export type CalendarErrorCode = (typeof CALENDAR_ERROR)[keyof typeof CALENDAR_ERROR]
