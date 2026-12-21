import { Branch, fallbackBranch } from '#domain/Branch'
import { Effect, Schema, Stream } from 'effect'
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
    editable: Schema.Boolean
  },
  ClickedRow: { index: Schema.Number },
  ClickedNewSession: {},
  ClickedNewWorktree: { repo: Schema.String },
  StartedSession: { sessionID: Schema.String, place: Schema.String },
  FailedSession: { message: Schema.String },
  ClickedBack: {},
  TypedTask: { text: Schema.String },
  PausedTyping: { task: Schema.String },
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

/** Only the form's final choice reaches this command. Never retry a launch. */
export class LaunchWorktree extends Command.Service<LaunchWorktree>()('launcher/LaunchWorktree', {
  args: { repoDir: Schema.String, task: Schema.String, branch: Branch },
  success: LauncherDialogMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const launches = yield* Launches

      return input =>
        launches.launch(input).pipe(
          Effect.match({
            onSuccess: launchID =>
              LauncherDialogMessage.Launched({ launchID, branch: input.branch }),
            onFailure: ({ message }) => LauncherDialogMessage.FailedLaunch({ message })
          })
        )
    })
  )
}

/** One request shared by preview and Create. Bound even a stalled browser connection. */
export const suggestionFor = (task: string) =>
  Stream.fromEffect(
    Effect.gen(function* () {
      const launches = yield* Launches

      return yield* launches.suggestBranch(task).pipe(
        Effect.retry({ times: 1 }),
        Effect.timeout('15 seconds'),
        Effect.match({
          onSuccess: suggestion => LauncherDialogMessage.SuggestedBranch({ task, ...suggestion }),
          onFailure: () =>
            LauncherDialogMessage.SuggestedBranch({
              task,
              branch: fallbackBranch(task),
              source: 'fallback'
            })
        })
      )
    })
  )

export const waitForPause = (task: string) =>
  Stream.fromEffect(
    Effect.as(Effect.sleep(suggestDelay), LauncherDialogMessage.PausedTyping({ task }))
  )
