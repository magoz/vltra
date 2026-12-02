import { Effect, Layer, Ref } from 'effect'
import { emptySeries } from '@/lib/data/vltra/host-history'
import type { HistorySeries } from '@/lib/data/vltra/host-history'
import { HostHistoryFile } from '@/lib/services/host-history/service'

export type FakeHostHistoryFile = {
  readonly layer: Layer.Layer<HostHistoryFile>
  /** Every save so far, oldest first. */
  readonly saves: Effect.Effect<ReadonlyArray<HistorySeries>>
}

/** In-memory history file: `saved` is what it loads; saves are recorded (and loaded next). */
export const makeFakeHostHistoryFile = (saved: HistorySeries = emptySeries) =>
  Effect.gen(function* () {
    const current = yield* Ref.make(saved)
    const saves = yield* Ref.make<ReadonlyArray<HistorySeries>>([])

    const layer = Layer.succeed(
      HostHistoryFile,
      HostHistoryFile.of({
        load: Ref.get(current),
        save: series =>
          Ref.set(current, series).pipe(
            Effect.andThen(Ref.update(saves, list => [...list, series]))
          )
      })
    )

    return { layer, saves: Ref.get(saves) } satisfies FakeHostHistoryFile
  })
