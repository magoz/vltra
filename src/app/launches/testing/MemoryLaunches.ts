import { LaunchRefused } from '#domain/LaunchRpcs'
import { Effect, Layer, Option, Ref } from 'effect'
import { Launches } from '../services/Launches.ts'

/** `Launches` in memory: records each dismissal; while `refusing` is set, refuses with it. */
export const makeMemoryLaunches = Effect.gen(function* () {
  const dismissed = yield* Ref.make<ReadonlyArray<string>>([])
  const refusing = yield* Ref.make(Option.none<string>())

  const layer = Layer.succeed(
    Launches,
    Launches.of({
      dismiss: id =>
        Effect.gen(function* () {
          const refusal = yield* Ref.get(refusing)

          if (Option.isSome(refusal)) return yield* new LaunchRefused({ message: refusal.value })

          yield* Ref.update(dismissed, all => [...all, id])
        })
    })
  )

  return { layer, dismissed, refusing }
})
