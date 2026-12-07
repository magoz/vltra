import { LaunchRefused, LaunchRpcs } from '#domain/LaunchRpcs'
import { Context, Effect, Layer, Predicate } from 'effect'
import { RpcClient } from 'effect/rpc'
import { AppRpcClient } from '../../rpc/AppRpcClient.ts'

/**
 * The browser's writes to a launch (DESIGN.md "Launcher and worktrees"): the dismissal of a failed
 * one (`×`). Every failure is a `LaunchRefused` with the words the user reads.
 */
export class Launches extends Context.Service<
  Launches,
  { readonly dismiss: (id: string) => Effect.Effect<void, LaunchRefused> }
>()('launches/Launches') {
  /** Over `LaunchRpcs` on the protocol the entry module provides (`AppRpcClient`). */
  static readonly layerRpc = Layer.effect(
    Launches,
    Effect.gen(function* () {
      const client = yield* RpcClient.make(LaunchRpcs)
      const { guard } = yield* AppRpcClient

      return Launches.of({
        dismiss: id =>
          guard(client.DismissLaunch({ id })).pipe(
            Effect.mapError(error =>
              Predicate.isTagged(error, 'LaunchRefused')
                ? error
                : new LaunchRefused({ message: 'Vltra did not answer' })
            )
          )
      })
    })
  )
}
