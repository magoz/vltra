import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'
import { Branch } from './Branch.ts'
import { BranchSuggestion } from './Vltra.ts'

// The launcher's writes (DESIGN.md "Launcher and worktrees"): a new worktree and its session
// (`Launch`), a new empty session in a checkout (`NewSession`), a branch for a task
// (`SuggestBranch`), and the dismissal of a failed launch. Served at `/api/rpc` by
// `src/server/launches/launch-rpc-handlers.server.ts`, with the Effects the server actions run.

const LaunchId = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200))

/** A launch to drop from the list (failed, or ready). */
export const DismissLaunchInput = Schema.Struct({ id: LaunchId })

export type DismissLaunchInput = typeof DismissLaunchInput.Type

/** An absolute path (the server checks it is a checkout). */
const Directory = Schema.String.check(
  Schema.isMaxLength(4096),
  Schema.makeFilter((value: string) => value.startsWith('/'), { message: 'Absolute path' })
)

/** The task a new worktree's agent gets (its first prompt and the session title). */
const Task = Schema.String.check(
  Schema.makeFilter((value: string) => value.trim() !== '', { message: 'Describe the task' }),
  Schema.isMaxLength(100_000)
)

/** A new worktree of `repoDir` on `branch`, its agent started on `task`. */
export const LaunchInput = Schema.Struct({ repoDir: Directory, branch: Branch, task: Task })

export type LaunchInput = typeof LaunchInput.Type

/** The launch, set up in the background: its progress comes through the event stream. */
export const Launched = Schema.Struct({ launchID: Schema.String })

/** A new empty session in a repository, worktree or folder. */
export const NewSessionInput = Schema.Struct({ directory: Directory })

export const NewSessionCreated = Schema.Struct({ sessionID: Schema.String })

export const SuggestBranchInput = Schema.Struct({ task: Task })

/** The server did not make the change: `message` is what the user reads. */
export class LaunchRefused extends Schema.TaggedError<LaunchRefused>()('LaunchRefused', {
  message: Schema.String
}) {}

export const LaunchRpcs = RpcGroup.make(
  Rpc.make('DismissLaunch', { payload: DismissLaunchInput, error: LaunchRefused }),
  Rpc.make('Launch', { payload: LaunchInput, success: Launched, error: LaunchRefused }),
  Rpc.make('NewSession', {
    payload: NewSessionInput,
    success: NewSessionCreated,
    error: LaunchRefused
  }),
  Rpc.make('SuggestBranch', {
    payload: SuggestBranchInput,
    success: BranchSuggestion,
    error: LaunchRefused
  })
)
