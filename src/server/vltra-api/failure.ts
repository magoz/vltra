import { Match } from 'effect'
import type { Schema } from 'effect'
import type { CrossSiteRequestError } from '@/server/http/same-origin'
import type {
  LaunchInProgressError,
  LaunchNotFoundError,
  NotACheckoutError,
  ProjectBusyError,
  RetireRefusedError,
  SessionNotFinishedError
} from '@/lib/data/vltra/errors'
import type {
  OpenCodeInvalidInputError,
  OpenCodeRejectedError,
  OpenCodeRequestError,
  OpenCodeUnavailableError,
  SessionNotFoundError
} from '@/lib/services/opencode/errors'
import type {
  PushDeviceNotFoundError,
  PushSendError,
  PushStoreError
} from '@/lib/services/push/service'
import type { SettingsStoreError } from '@/lib/services/settings/service'
import type { WatcherRefusedError, WatcherUnavailableError } from '@/lib/services/watcher/service'
import type { WorktreeRetireError } from '@/lib/services/worktrees/service'

// The expected failures of Vltra's writes (server actions, JSON routes, RPCs) and their
// user-safe messages.

export type VltraActionError =
  | CrossSiteRequestError
  | Schema.SchemaError
  | OpenCodeInvalidInputError
  | OpenCodeRequestError
  | OpenCodeUnavailableError
  | SessionNotFoundError
  | SessionNotFinishedError
  | OpenCodeRejectedError
  | NotACheckoutError
  | RetireRefusedError
  | WorktreeRetireError
  | ProjectBusyError
  | LaunchNotFoundError
  | LaunchInProgressError
  | PushStoreError
  | PushDeviceNotFoundError
  | PushSendError
  | SettingsStoreError
  | WatcherUnavailableError
  | WatcherRefusedError

/** User-facing words for the OpenCode calls that write; reads keep the generic message. */
const requestFailures = new Map([
  ['session.update', 'OpenCode could not mark it done'],
  ['session.prompt', 'OpenCode could not send the prompt'],
  ['session.interrupt', 'OpenCode could not interrupt the session'],
  ['permission.reply', 'OpenCode could not record the reply'],
  ['session.form.reply', 'OpenCode could not record the answer'],
  ['location.get', 'OpenCode could not open the repository'],
  ['session.create', 'OpenCode could not create the session'],
  ['worktree.remove', 'OpenCode could not remove the worktree'],
  ['session.remove', 'OpenCode could not delete a session']
])

/**
 * The user-safe message for an expected failure: the server actions' `Error` message and the
 * JSON routes' `{ error }`.
 */
export const failureMessage = (error: VltraActionError): string =>
  Match.value(error).pipe(
    Match.tagsExhaustive({
      CrossSiteRequestError: () => 'Request rejected',
      SchemaError: () => 'Invalid input',
      OpenCodeInvalidInputError: invalid => invalid.message,
      SessionNotFoundError: () => 'Session not found',
      SessionNotFinishedError: () => 'Only a finished session can be marked done or snoozed',
      OpenCodeUnavailableError: () => 'OpenCode is not reachable',
      // OpenCode's own words (sanitized), e.g. the worktree plugin's refusals.
      OpenCodeRejectedError: rejected => rejected.message,
      NotACheckoutError: () => 'Not a git checkout',
      RetireRefusedError: refused => refused.reason,
      // worktree-manage's own sanitized reason, e.g. a dirty checkout or a Herdr pane there.
      WorktreeRetireError: failed => failed.message,
      ProjectBusyError: ({ busy }) =>
        `${busy} ${busy === 1 ? 'session there is' : 'sessions there are'} working or blocked`,
      LaunchNotFoundError: () => 'That launch is gone',
      LaunchInProgressError: () => 'The launch is still running',
      OpenCodeRequestError: failed =>
        requestFailures.get(failed.operation) ?? 'OpenCode request failed',
      PushStoreError: () => 'Vltra could not save the notification settings',
      PushDeviceNotFoundError: () => 'This device no longer gets notifications',
      PushSendError: failed => `The push service refused: ${failed.message}`,
      SettingsStoreError: () => 'Vltra could not save the settings',
      WatcherUnavailableError: () => 'Watcher is not running, so nothing can be launched',
      // Watcher's own words, e.g. an invalid branch.
      WatcherRefusedError: refused => refused.message
    })
  )
