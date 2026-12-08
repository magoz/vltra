import { LaunchRefused, LaunchRpcs } from '#domain/LaunchRpcs'
import type { LaunchInput } from '#domain/LaunchRpcs'
import type { BranchSuggestion } from '#domain/Vltra'
import { Context, Effect, Layer, Predicate } from 'effect'
import { RpcClient } from 'effect/rpc'
import { AppRpcClient } from '../../rpc/AppRpcClient.ts'

/**
 * The browser's launcher writes (DESIGN.md "Launcher and worktrees"): a new worktree and its
 * session, a new empty session in a checkout, a branch for a task, and the dismissal of a failed
 * launch (`×`). Every failure is a `LaunchRefused` with the words the user reads.
 */
export class Launches extends Context.Service<
  Launches,
  {
    readonly dismiss: (id: string) => Effect.Effect<void, LaunchRefused>
    /** Returns at once with the launch's id; the worktree is set up in the background. */
    readonly launch: (input: LaunchInput) => Effect.Effect<string, LaunchRefused>
    /** A new empty session in `directory`: its id. */
    readonly newSession: (directory: string) => Effect.Effect<string, LaunchRefused>
    /** A branch for `task`: the model's, else the task's slug. */
    readonly suggestBranch: (task: string) => Effect.Effect<BranchSuggestion, LaunchRefused>
  }
>()('launches/Launches') {
  /** Over `LaunchRpcs` on the protocol the entry module provides (`AppRpcClient`). */
  static readonly layerRpc = Layer.effect(
    Launches,
    Effect.gen(function* () {
      const client = yield* RpcClient.make(LaunchRpcs)
      const { guard } = yield* AppRpcClient

      const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        guard(effect).pipe(
          Effect.mapError(error =>
            Predicate.isTagged(error, 'LaunchRefused')
              ? error
              : new LaunchRefused({ message: 'Vltra did not answer' })
          )
        )

      return Launches.of({
        dismiss: id => refusal(client.DismissLaunch({ id })),
        launch: input => Effect.map(refusal(client.Launch(input)), ({ launchID }) => launchID),
        newSession: directory =>
          Effect.map(refusal(client.NewSession({ directory })), ({ sessionID }) => sessionID),
        suggestBranch: task => refusal(client.SuggestBranch({ task }))
      })
    })
  )
}
