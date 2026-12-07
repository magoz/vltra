import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'

// The browser's writes to a launch (a worktree and its session being set up): only the dismissal
// of a failed one so far; the launcher's own come with its slice. Served at `/api/rpc` by
// `src/server/launches/launch-rpc-handlers.server.ts`, with the Effects the server actions run.

const LaunchId = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200))

/** A launch to drop from the list (failed, or ready). */
export const DismissLaunchInput = Schema.Struct({ id: LaunchId })

export type DismissLaunchInput = typeof DismissLaunchInput.Type

/** The server did not make the change: `message` is what the user reads. */
export class LaunchRefused extends Schema.TaggedError<LaunchRefused>()('LaunchRefused', {
  message: Schema.String
}) {}

export const LaunchRpcs = RpcGroup.make(
  Rpc.make('DismissLaunch', { payload: DismissLaunchInput, error: LaunchRefused })
)
