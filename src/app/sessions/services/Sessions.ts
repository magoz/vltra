import { SessionRefused, SessionRpcs } from '#domain/SessionRpcs'
import type { MarkViewedOutcome } from '#domain/SessionRpcs'
import type { MarkHandledOutcome, ReopenOutcome } from '#domain/Vltra'
import { Context, Effect, Layer, Predicate } from 'effect'
import { RpcClient } from 'effect/rpc'
import { AppRpcClient } from '../../rpc/AppRpcClient.ts'

/**
 * The browser's writes to a session (DESIGN.md "Handled", "Snooze"): Done, Undo / Reopen, Snooze /
 * Wake, and OpenCode's read marker. Every failure is a `SessionRefused` with the words the user
 * reads; a lost call says so in the same shape.
 */
export class Sessions extends Context.Service<
  Sessions,
  {
    readonly markHandled: (sessionID: string) => Effect.Effect<MarkHandledOutcome, SessionRefused>
    readonly reopen: (sessionID: string) => Effect.Effect<ReopenOutcome, SessionRefused>
    readonly markViewed: (sessionID: string) => Effect.Effect<MarkViewedOutcome, SessionRefused>
    readonly snooze: (sessionID: string, until: number) => Effect.Effect<void, SessionRefused>
    readonly unsnooze: (sessionID: string) => Effect.Effect<void, SessionRefused>
  }
>()('sessions/Sessions') {
  /** Over `SessionRpcs` on the protocol the entry module provides (`AppRpcClient`). */
  static readonly layerRpc = Layer.effect(
    Sessions,
    Effect.gen(function* () {
      const client = yield* RpcClient.make(SessionRpcs)
      const { guard } = yield* AppRpcClient

      const call = <A, E>(effect: Effect.Effect<A, E>) =>
        guard(effect).pipe(
          Effect.mapError(error =>
            Predicate.isTagged(error, 'SessionRefused')
              ? error
              : new SessionRefused({ message: 'Vltra did not answer' })
          )
        )

      return Sessions.of({
        markHandled: sessionID => call(client.MarkHandled({ sessionID })),
        reopen: sessionID => call(client.Reopen({ sessionID })),
        markViewed: sessionID => call(client.MarkViewed({ sessionID })),
        snooze: (sessionID, until) => call(client.Snooze({ sessionID, until })),
        unsnooze: sessionID => call(client.Unsnooze({ sessionID }))
      })
    })
  )
}
