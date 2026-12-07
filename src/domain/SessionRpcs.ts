import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'
import { MarkHandledOutcome, ReopenOutcome } from './Vltra.ts'

// The browser's writes to a session (Done, Undo / Reopen, Snooze / Wake, viewed), served at
// `/api/rpc` by `src/server/sessions/session-rpc-handlers.server.ts` with the same Effects the Next
// app's server actions run (`src/lib/data/vltra/actions.ts`). Their inputs are the server actions'
// and the terminal plugin's too.

const SessionId = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200))

export const MarkHandledInput = Schema.Struct({ sessionID: SessionId })

export type MarkHandledInput = typeof MarkHandledInput.Type

export const ReopenInput = Schema.Struct({ sessionID: SessionId })

export type ReopenInput = typeof ReopenInput.Type

export const MarkViewedInput = Schema.Struct({ sessionID: SessionId })

export type MarkViewedInput = typeof MarkViewedInput.Type

/** Snooze until `until` (epoch ms; the browser picks it: a day at the time set in Settings). */
export const SnoozeInput = Schema.Struct({ sessionID: SessionId, until: Schema.Finite })

export type SnoozeInput = typeof SnoozeInput.Type

export const UnsnoozeInput = Schema.Struct({ sessionID: SessionId })

export type UnsnoozeInput = typeof UnsnoozeInput.Type

export const MarkViewedOutcome = Schema.Literals(['marked', 'already-viewed'])

export type MarkViewedOutcome = typeof MarkViewedOutcome.Type

/**
 * The server did not make the change: `message` is what the user reads (the server actions'
 * user-safe words, `src/server/vltra-api/failure.ts`).
 */
export class SessionRefused extends Schema.TaggedError<SessionRefused>()('SessionRefused', {
  message: Schema.String
}) {}

export const SessionRpcs = RpcGroup.make(
  /** Done: the latest run of a finished root session handled. */
  Rpc.make('MarkHandled', {
    payload: MarkHandledInput,
    success: MarkHandledOutcome,
    error: SessionRefused
  }),
  /** Undo of Done, and Reopen: the handled marker removed. */
  Rpc.make('Reopen', { payload: ReopenInput, success: ReopenOutcome, error: SessionRefused }),
  /** OpenCode's own read marker, for its unread dots (never Vltra state). */
  Rpc.make('MarkViewed', {
    payload: MarkViewedInput,
    success: MarkViewedOutcome,
    error: SessionRefused
  }),
  /** A finished session out of the needs-me list until `until`, or its next run. */
  Rpc.make('Snooze', { payload: SnoozeInput, error: SessionRefused }),
  /** A snoozed session back now. */
  Rpc.make('Unsnooze', { payload: UnsnoozeInput, error: SessionRefused })
)
