import { SessionRefused } from '#domain/SessionRpcs'
import { Effect, Layer, Ref } from 'effect'
import { Sessions } from '../services/Sessions.ts'

/** A write the page made, in order. */
export type SessionWrite =
  | { readonly op: 'markHandled'; readonly sessionID: string }
  | { readonly op: 'reopen'; readonly sessionID: string }
  | { readonly op: 'markViewed'; readonly sessionID: string }
  | { readonly op: 'snooze'; readonly sessionID: string; readonly until: number }
  | { readonly op: 'unsnooze'; readonly sessionID: string }

/**
 * `Sessions` in memory: records every write; a write of an op in `refusing` fails with that
 * message, as the server's refusal would.
 */
export const makeMemorySessions = Effect.gen(function* () {
  const writes = yield* Ref.make<ReadonlyArray<SessionWrite>>([])
  const refusing = yield* Ref.make<ReadonlyMap<SessionWrite['op'], string>>(new Map())

  const record = (write: SessionWrite) =>
    Effect.gen(function* () {
      const refusal = (yield* Ref.get(refusing)).get(write.op)

      if (refusal !== undefined) return yield* new SessionRefused({ message: refusal })

      yield* Ref.update(writes, all => [...all, write])
    })

  const layer = Layer.succeed(
    Sessions,
    Sessions.of({
      markHandled: sessionID =>
        Effect.as(record({ op: 'markHandled', sessionID }), 'handled' as const),
      reopen: sessionID => Effect.as(record({ op: 'reopen', sessionID }), 'reopened' as const),
      markViewed: sessionID =>
        Effect.as(record({ op: 'markViewed', sessionID }), 'marked' as const),
      snooze: (sessionID, until) => record({ op: 'snooze', sessionID, until }),
      unsnooze: sessionID => record({ op: 'unsnooze', sessionID })
    })
  )

  return { layer, writes, refusing }
})
