import { fromSnapshot } from '#domain/Board'
import type { LiveVltra } from '#domain/Board'
import { followChange, LiveStep, LiveVltraSchema, reconnectDelay } from '#domain/LiveFeed'
import { Duration, Effect, Ref, Schedule, Stream } from 'effect'
import { Query } from 'effect/ui'
import { Vltra } from '../vltra/services/Vltra.ts'

type Signal = typeof Query.Visibility.Service

/** Resolves the next time `signal` turns true (the page shows again). */
const turnsTrue = (signal: Signal) =>
  Effect.callback<void>(resume => {
    const unsubscribe = signal.subscribe(value => {
      if (value) resume(Effect.void)
    })

    return Effect.sync(unsubscribe)
  })

/**
 * The vltra kept live (`use-vltra-live.ts`'s behaviour): each connection to the event stream
 * reloads the snapshot after its `initial` event (and after a change naming an unknown project),
 * then applies every other change in place (`followChange`). When the link drops, the last vltra
 * stays shown, marked reconnecting (`Query.reconnecting`), and the next connection opens after 1s,
 * 2s, 4s… up to 30s, or at once (counting from 1s again) when the page shows again. A read that
 * fails (the snapshot) drops the connection the same way.
 */
export const followVltra = (
  vltra: Vltra['Service'],
  visibility: Signal
): Stream.Stream<LiveVltra> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const failures = yield* Ref.make(0)

      const wait = Effect.gen(function* () {
        yield* Query.reconnecting

        const attempt = yield* Ref.getAndUpdate(failures, n => n + 1)

        const shown = yield* Effect.raceFirst(
          Effect.as(Effect.sleep(Duration.millis(reconnectDelay(attempt))), false),
          Effect.as(turnsTrue(visibility), true)
        )

        if (shown) yield* Ref.set(failures, 0)
      })

      const connection = vltra.changes.pipe(
        Stream.mapAccumEffect(
          (): LiveVltra | undefined => undefined,
          (live, change) =>
            LiveStep.$match(followChange(live, change), {
              Reload: () =>
                Effect.map(vltra.snapshot, snapshot => {
                  const next = fromSnapshot(snapshot)

                  return [next, [next]] as const
                }),
              Applied: ({ live: next }) => Effect.succeed([next, [next]] as const)
            })
        )
      )

      return connection.pipe(
        Stream.tap(() => Ref.set(failures, 0)),
        Stream.tapError(() => wait),
        Stream.retry(Schedule.forever),
        // The schedule never ends, so no failure gets here.
        Stream.orDie
      )
    })
  )

/**
 * The live vltra, one entry for the whole page: every view of it shares the one event stream.
 * While reconnecting it holds the last value with `waiting: true`.
 */
export class FollowVltra extends Query.StreamService<FollowVltra>()('vltra/FollowVltra', {
  success: LiveVltraSchema
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra
      const visibility = yield* Query.Visibility

      return () => followVltra(vltra, visibility)
    })
  )
}
