import { branchToName } from '#domain/Branch'
import { Effect, Option, Schema, Stream } from 'effect'
import { Command, UiSchema } from 'effect/ui'
import { Launches } from './services/Launches.ts'

// The launcher's Schemas and Commands (DESIGN.md "Launcher and worktrees"), apart from its view
// (`components/LauncherDialog.ts`, a chunk of its own) so the shell provides them without
// loading it.

/** Quiet time after typing the task before a branch is suggested. */
export const suggestDelay = '600 millis'

/** What the launcher opens on: the repository picker, or a new worktree in `repo`. */
export const LauncherRequest = UiSchema.TaggedEnum({
  Pick: {},
  NewWorktree: { repo: Schema.String }
})

export type LauncherRequest = typeof LauncherRequest.Type

export const LauncherDialogEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  /** A new session started in `place`: the shell opens it in Agents. */
  StartedSession: { sessionID: Schema.String, place: Schema.String },
  FailedSession: { message: Schema.String },
  /** A worktree is being set up: the shell waits for its session. */
  Launched: { launchID: Schema.String, branch: Schema.String }
})

export const Suggestion = Schema.Struct({
  task: Schema.String,
  branch: Schema.String,
  source: Schema.Literals(['model', 'fallback'])
})

export const LauncherDialogMessage = UiSchema.TaggedEnum({
  /** The dialog asks to close (`reason`: Escape, Android's back `close-watcher`, …). */
  RequestedCloseDialog: { reason: Schema.String },
  TypedQuery: { text: Schema.String },
  PressedKey: {
    key: Schema.String,
    shift: Schema.Boolean,
    editable: Schema.Boolean,
    composing: Schema.Boolean
  },
  ClickedRow: { index: Schema.Number },
  ClickedNewSession: {},
  ClickedNewWorktree: { repo: Schema.String },
  StartedSession: { sessionID: Schema.String, place: Schema.String },
  FailedSession: { message: Schema.String },
  ClickedBack: {},
  TypedTask: { text: Schema.String },
  TypedBranch: { text: Schema.String },
  SuggestedBranch: Suggestion.fields,
  SubmittedWorktree: {},
  Launched: { launchID: Schema.String, branch: Schema.String },
  FailedLaunch: { message: Schema.String },
  // The phone's screen (`components/LauncherPhone.ts`).
  /** A row tapped: the dock acts there. */
  SelectedPhoneRow: { key: Schema.String },
  /** A repository's worktrees unfolded under it, or folded away. */
  ToggledFold: { directory: Schema.String },
  /** `N more · show`: every worktree of the repository. */
  ShowedAllWorktrees: { directory: Schema.String },
  ClickedPhoneNewSession: {},
  /** Enter in the search: the keyboard goes away (no keys on the phone). */
  PressedSearchEnter: {}
})

export type LauncherDialogMessage = typeof LauncherDialogMessage.Type

/** A new empty session in a row's checkout. */
export class StartSession extends Command.Service<StartSession>()('launcher/StartSession', {
  args: { directory: Schema.String, place: Schema.String },
  success: LauncherDialogMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const launches = yield* Launches

      return ({ directory, place }) =>
        launches.newSession(directory).pipe(
          Effect.match({
            onSuccess: sessionID => LauncherDialogMessage.StartedSession({ sessionID, place }),
            onFailure: ({ message }) => LauncherDialogMessage.FailedSession({ message })
          })
        )
    })
  )
}

/**
 * A new worktree of `repoDir` for `task` on `branch`, or, without one, on the branch suggested for
 * the task (asked at once: Create came before the suggestion).
 */
export class LaunchWorktree extends Command.Service<LaunchWorktree>()('launcher/LaunchWorktree', {
  args: { repoDir: Schema.String, task: Schema.String, branch: Schema.NullOr(Schema.String) },
  success: LauncherDialogMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const launches = yield* Launches

      return ({ repoDir, task, branch }) =>
        Effect.gen(function* () {
          const chosen =
            branch ??
            (yield* launches.suggestBranch(task).pipe(
              Effect.map(suggestion => suggestion.branch),
              Effect.orElseSucceed(() => '')
            ))

          if (Option.isNone(branchToName(chosen))) {
            return LauncherDialogMessage.FailedLaunch({
              message: `Not a valid branch name: ${chosen}`
            })
          }

          return yield* launches.launch({ repoDir, branch: chosen, task }).pipe(
            Effect.match({
              onSuccess: launchID => LauncherDialogMessage.Launched({ launchID, branch: chosen }),
              onFailure: ({ message }) => LauncherDialogMessage.FailedLaunch({ message })
            })
          )
        })
    })
  )
}

/** The branch suggested for `task` once typing pauses (the slug when the model cannot). */
export const suggestionFor = (task: string) =>
  Stream.fromEffect(
    Effect.gen(function* () {
      yield* Effect.sleep(suggestDelay)

      const launches = yield* Launches
      const suggestion = yield* launches.suggestBranch(task)

      return LauncherDialogMessage.SuggestedBranch({ task, ...suggestion })
    })
  ).pipe(Stream.catch(() => Stream.empty))
