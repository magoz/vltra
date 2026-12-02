import { Clock, Effect, Option, Schema } from 'effect'
import { fromSnapshot, projectKey } from '@/lib/data/vltra/board'
import { busyStates } from '@/lib/data/vltra/checkouts'
import { ProjectBusyError, SessionNotFinishedError } from '@/lib/data/vltra/errors'
import { folderGone } from '@/lib/data/vltra/folders'
import { snapshotRows } from '@/lib/data/vltra/snapshot'
import { canMarkDone, isHandled, isReopened } from '@/lib/data/vltra/state'
import { VltraStore } from '@/lib/data/vltra/store'
import type { VltraRow, MarkHandledOutcome, ReopenOutcome } from '@/lib/data/vltra/types'
import { OpenCodeInvalidInputError, SessionNotFoundError } from '@/lib/services/opencode/errors'
import { OpenCode } from '@/lib/services/opencode/service'
import type { OpenCodeConnection } from '@/lib/services/opencode/service'

// Typed inputs and Effects for Vltra's session mutations: the web's server actions and the
// terminal plugin's JSON routes.

const Id = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200))

export const MarkHandledInput = Schema.Struct({ sessionID: Id })

export type MarkHandledInput = typeof MarkHandledInput.Type

export const ReopenInput = Schema.Struct({ sessionID: Id })

export type ReopenInput = typeof ReopenInput.Type

export const MarkViewedInput = Schema.Struct({ sessionID: Id })

export type MarkViewedInput = typeof MarkViewedInput.Type

/** Snooze until `until` (epoch ms; the browser picks it: a day at the time set in Settings). */
export const SnoozeInput = Schema.Struct({ sessionID: Id, until: Schema.Finite })

export type SnoozeInput = typeof SnoozeInput.Type

export const UnsnoozeInput = Schema.Struct({ sessionID: Id })

export type UnsnoozeInput = typeof UnsnoozeInput.Type

/** The longest snooze: a date further out is a typo, not a plan. */
export const maxSnooze = 366 * 24 * 60 * 60 * 1000

/** A project on Projects: its `projectKey` (a project id, or `other`). */
export const DeleteProjectInput = Schema.Struct({ project: Id })

export type DeleteProjectInput = typeof DeleteProjectInput.Type

export type MarkViewedOutcome = 'marked' | 'already-viewed'

/** Runs `run` against a fresh OpenCode connection (discovered per call). */
export const withConnection = <A, E, R>(
  run: (connection: OpenCodeConnection) => Effect.Effect<A, E, R>
) =>
  Effect.gen(function* () {
    const opencode = yield* OpenCode
    const connection = yield* opencode.connect

    return yield* run(connection)
  })

const readSession = (connection: OpenCodeConnection, sessionID: string) =>
  Effect.flatMap(connection.session(sessionID), found =>
    Option.match(found, {
      onNone: () => Effect.fail(new SessionNotFoundError({ sessionID })),
      onSome: Effect.succeed
    })
  )

/**
 * Mark the latest run of a finished root session handled: `metadata.vltra.handled = idle`, with
 * `idle` read fresh from OpenCode (clearing a `reopened` marker). Rejected unless the watcher sees
 * the root row finished, or ended and only waiting on background scripts (`canMarkDone`: not
 * running, nothing pending in its subtree); already handled runs are
 * left alone, and so are sessions whose folder is gone unless I reopened them.
 */
export const markHandled = (input: MarkHandledInput) =>
  Effect.gen(function* () {
    const view = yield* Effect.flatMap(VltraStore, store => store.view)
    const row = snapshotRows(view.snapshot).find(item => item.id === input.sessionID)

    if (row === undefined) {
      // Not a root row: a subagent (or archived), or a session Vltra does not know.
      return yield* view.model.sessions.has(input.sessionID)
        ? new SessionNotFinishedError({ sessionID: input.sessionID })
        : new SessionNotFoundError({ sessionID: input.sessionID })
    }

    if (!canMarkDone(row) && row.state !== 'handled') {
      return yield* new SessionNotFinishedError({ sessionID: input.sessionID, state: row.state })
    }

    const gone = yield* folderGone(row.directory)

    return yield* withConnection(connection =>
      Effect.gen(function* () {
        const info = yield* readSession(connection, input.sessionID)

        if (info.idle === undefined || isHandled(info) || (gone && !isReopened(info))) {
          const outcome: MarkHandledOutcome = 'already-handled'

          return outcome
        }

        yield* connection.setHandled({ sessionID: input.sessionID, handled: info.idle })

        const outcome: MarkHandledOutcome = 'handled'

        return outcome
      })
    )
  })

/**
 * Undo / Reopen: remove the handled marker, so the latest run is finished again. A session whose
 * folder is gone counts as handled without one, so its run is marked reopened instead
 * (`metadata.vltra.reopened = idle`).
 */
export const reopen = (input: ReopenInput) =>
  withConnection(connection =>
    Effect.gen(function* () {
      const info = yield* readSession(connection, input.sessionID)

      if (yield* folderGone(info.directory)) {
        if (info.idle === undefined || isReopened(info)) {
          const outcome: ReopenOutcome = 'not-handled'

          return outcome
        }

        yield* connection.setHandled({
          sessionID: input.sessionID,
          handled: undefined,
          reopened: info.idle
        })

        const outcome: ReopenOutcome = 'reopened'

        return outcome
      }

      if (info.handled === undefined) {
        const outcome: ReopenOutcome = 'not-handled'

        return outcome
      }

      yield* connection.setHandled({ sessionID: input.sessionID, handled: undefined })

      const outcome: ReopenOutcome = 'reopened'

      return outcome
    })
  )

/**
 * Snooze a finished root session's latest run until `until`: `metadata.vltra.snoozed = { idle,
 * until }`, with `idle` read fresh from OpenCode, so the run that ends next brings it back. Only
 * finished rows (blocked ones wait on me; working ones are not mine to hide), and only a time
 * ahead, within `maxSnooze`.
 */
export const snooze = (input: SnoozeInput) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis

    if (input.until <= now || input.until > now + maxSnooze) {
      return yield* new OpenCodeInvalidInputError({
        field: 'until',
        message: 'Pick a time ahead, within a year'
      })
    }

    const view = yield* Effect.flatMap(VltraStore, store => store.view)
    const row = snapshotRows(view.snapshot).find(item => item.id === input.sessionID)

    if (row === undefined) {
      return yield* view.model.sessions.has(input.sessionID)
        ? new SessionNotFinishedError({ sessionID: input.sessionID })
        : new SessionNotFoundError({ sessionID: input.sessionID })
    }

    if (row.state !== 'finished') {
      return yield* new SessionNotFinishedError({ sessionID: input.sessionID, state: row.state })
    }

    yield* withConnection(connection =>
      Effect.gen(function* () {
        const info = yield* readSession(connection, input.sessionID)

        if (info.idle === undefined) {
          return yield* new SessionNotFinishedError({ sessionID: input.sessionID })
        }

        yield* connection.setSnoozed({
          sessionID: input.sessionID,
          snoozed: { idle: info.idle, until: input.until }
        })
      })
    )
  })

/** Bring a snoozed session back now: remove its snooze marker (none: nothing to do). */
export const unsnooze = (input: UnsnoozeInput) =>
  withConnection(connection =>
    Effect.gen(function* () {
      const info = yield* readSession(connection, input.sessionID)

      if (info.snoozed === undefined) return

      yield* connection.setSnoozed({ sessionID: input.sessionID, snoozed: undefined })
    })
  )

/**
 * OpenCode's own read marker, for its unread dots (opening a session's panel): post the session's
 * current `time.idle` to `POST /api/session/:id/view`. Never changes Vltra state.
 */
export const markViewed = (input: MarkViewedInput) =>
  withConnection(connection =>
    Effect.gen(function* () {
      const { idle, viewed } = yield* readSession(connection, input.sessionID)

      if (idle === undefined || (viewed !== undefined && viewed >= idle)) {
        const outcome: MarkViewedOutcome = 'already-viewed'

        return outcome
      }

      yield* connection.view({ sessionID: input.sessionID, idle })

      const outcome: MarkViewedOutcome = 'marked'

      return outcome
    })
  )

/**
 * Delete a project (a Projects page's `⋯`): every session Vltra knows filed under it (its
 * `projectKey`, so `other` is the global project's), subagents and archived ones included, removed
 * in OpenCode for good (messages too; also with the folder gone). Refused while any of its rows is
 * working or blocked. Returns how many sessions were removed; they leave with their
 * `session.deleted`.
 */
export const deleteProject = (input: DeleteProjectInput) =>
  Effect.gen(function* () {
    const view = yield* Effect.flatMap(VltraStore, store => store.view)
    const live = fromSnapshot(view.snapshot)
    const inProject = (row: Pick<VltraRow, 'projectID'>) => projectKey(live, row) === input.project

    const busy = snapshotRows(view.snapshot).filter(
      row => inProject(row) && busyStates.includes(row.state)
    ).length

    if (busy > 0) return yield* new ProjectBusyError({ project: input.project, busy })

    const sessions = Array.from(view.model.sessions.values(), session => session.info).filter(
      inProject
    )

    yield* withConnection(connection =>
      // One at a time: removing a parent may remove its subagents too (then theirs is a no-op).
      Effect.forEach(sessions, session => connection.removeSession(session.id), { discard: true })
    )

    return sessions.length
  })
