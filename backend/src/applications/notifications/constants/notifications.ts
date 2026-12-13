import { ACTION } from '../../../common/constants.js'

export enum NOTIFICATION_APP {
  COMMENTS = 'comments',
  SPACES = 'spaces',
  CALENDAR = 'calendar',
  SPACE_ROOTS = 'spaces_roots',
  SHARES = 'shares',
  LINKS = 'links',
  SYNC = 'sync',
  AUTH_LOCKED = 'auth_locked',
  AUTH_2FA = 'auth_2fa',
  UNLOCK_REQUEST = 'unlock_request',
  UPDATE_AVAILABLE = 'server_update_available'
}

export const NOTIFICATION_APP_EVENT = {
  COMMENTS: 'commented',
  SPACES: {
    [ACTION.ADD]: 'You now have access to the space',
    [ACTION.DELETE]: 'You no longer have access to the space',
    [ACTION.DELETE_PERMANENTLY]: 'This space has been permanently deleted'
  },
  SPACE_ROOTS: {
    [ACTION.ADD]: 'anchored',
    [ACTION.DELETE]: 'unanchored'
  },
  SHARES: {
    [ACTION.ADD]: 'shared with you',
    [ACTION.DELETE]: 'no longer share with you'
  },
  SHARES_WITHOUT_OWNER: {
    [ACTION.ADD]: 'You now have access to the share',
    [ACTION.DELETE]: 'You no longer have access to the share',
    [ACTION.DELETE_PERMANENTLY]: 'You are no longer a member of the parent share, your child share has been deleted'
  },
  LINKS: {
    [ACTION.ADD]: 'shared with you',
    [ACTION.UPDATE]: 'You now have access to the space'
  },
  CALENDAR: {
    calendar_member_added: 'You now have access to the calendar',
    calendar_member_removed: 'You no longer have access to the calendar',
    calendar_member_role_updated: 'Your role has been changed on the calendar',
    calendar_deleted: 'This calendar has been deleted',
    calendar_event_created: 'A new event has been scheduled',
    calendar_event_updated: 'An event has been updated',
    calendar_event_deleted: 'An event has been deleted'
  },
  SYNC: {
    [ACTION.DELETE]: 'You are no longer synchronizing'
  },
  AUTH_2FA: {
    [ACTION.ADD]: 'Two-factor authentication (2FA) on your account has been enabled',
    [ACTION.DELETE]: 'Two-factor authentication (2FA) on your account has been disabled'
  },
  AUTH_LOCKED: 'Your account is temporarily locked for 15 minutes due to too many failed sign-in attempts',
  UNLOCK_REQUEST: 'sends you a request to unlock the file',
  UPDATE_AVAILABLE: 'A new update is available'
}
