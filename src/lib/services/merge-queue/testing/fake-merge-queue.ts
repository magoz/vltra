import { Effect, Layer, Ref, Schema } from 'effect'
import { MergeQueue, MergeQueueUnavailableError } from '@/lib/services/merge-queue/service'
import { readStatus, StatusWire } from '@/lib/services/merge-queue/wire'
import type { Status } from '@/lib/services/merge-queue/wire'
import contract from '@/lib/services/merge-queue/testing/queue.contract.json'
import live from '@/lib/services/merge-queue/testing/status-live.json'

/**
 * `GET /api/status` as `merge-queue` answered on the box at 21:32 UTC on 2026-12-08: nothing on the
 * box (an empty `queue`), o-o's #813 failed at its gate, four merged and deployed in the hour, and
 * `main`'s latest run failed seven minutes before.
 */
export const liveStatus = Schema.decodeUnknownEffect(StatusWire)(live).pipe(
  Effect.map(readStatus),
  Effect.orDie
)

/**
 * The live capture with `merge-queue`'s contract for `queue` (magoz/merge-queue
 * `src/api/testing/queue.contract.json`, a69cc03): three runs admitted, two waiting, a gate run not
 * listed yet, a merge waiting for #813.
 */
export const contractStatus = Schema.decodeUnknownEffect(StatusWire)({
  ...live,
  queue: contract
}).pipe(Effect.map(readStatus), Effect.orDie)

export type FakeMergeQueue = {
  readonly layer: Layer.Layer<MergeQueue>
  /** What `status` answers from now on (none: `merge-queue` is down). */
  readonly setStatus: (status: Status | undefined) => Effect.Effect<void>
  /** How many times `status` was read. */
  readonly reads: Effect.Effect<number>
}

/** An in-memory `merge-queue`: `status` answers what was set, else fails as unreachable. */
export const makeFakeMergeQueue = (initial: Status | undefined) =>
  Effect.gen(function* () {
    const current = yield* Ref.make(initial)
    const reads = yield* Ref.make(0)

    const fake: FakeMergeQueue = {
      layer: Layer.succeed(
        MergeQueue,
        MergeQueue.of({
          status: Effect.gen(function* () {
            yield* Ref.update(reads, count => count + 1)

            const status = yield* Ref.get(current)

            return status === undefined
              ? yield* new MergeQueueUnavailableError({ message: 'merge-queue unreachable' })
              : status
          })
        })
      ),
      setStatus: status => Ref.set(current, status),
      reads: Ref.get(reads)
    }

    return fake
  })
