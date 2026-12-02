import { Effect, Layer, Ref } from 'effect'
import type { HistoryPoint } from '@/lib/data/vltra/host-history'
import { HostHistoryFile } from '@/lib/services/host-history/service'

export type FakeHostHistoryFile = {
  readonly layer: Layer.Layer<HostHistoryFile>
  /** Every save so far, oldest first. */
  readonly saves: Effect.Effect<ReadonlyArray<ReadonlyArray<HistoryPoint>>>
}

/** In-memory history file: `saved` is what it loads; saves are recorded (and loaded next). */
export const makeFakeHostHistoryFile = (saved: ReadonlyArray<HistoryPoint> = []) =>
  Effect.gen(function* () {
    const current = yield* Ref.make(saved)
    const saves = yield* Ref.make<ReadonlyArray<ReadonlyArray<HistoryPoint>>>([])

    const layer = Layer.succeed(
      HostHistoryFile,
      HostHistoryFile.of({
        load: Ref.get(current),
        save: points =>
          Ref.set(current, points).pipe(
            Effect.andThen(Ref.update(saves, list => [...list, points]))
          )
      })
    )

    return { layer, saves: Ref.get(saves) } satisfies FakeHostHistoryFile
  })
