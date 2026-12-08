import { Config, Duration, Effect, Layer, Schema } from 'effect'
import { MergeQueue, MergeQueueUnavailableError } from '@/lib/services/merge-queue/service'
import { Status } from '@/lib/services/merge-queue/wire'

/** `merge-queue`'s base URL (`VLTRA_MERGE_QUEUE_URL`), on loopback by default. */
export const mergeQueueUrl = Config.String('VLTRA_MERGE_QUEUE_URL').pipe(
  Config.withDefault('http://127.0.0.1:8321')
)

const requestTimeout = Duration.seconds(10)

const decodeStatus = Schema.decodeUnknownEffect(Schema.fromJsonString(Status))

const unavailable = (message: string) => () => new MergeQueueUnavailableError({ message })

/** Reads `<base>/api/status` on every call (`merge-queue` keeps its own readings). */
export const makeMergeQueue = (base: string) =>
  MergeQueue.of({
    status: Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: signal => fetch(new URL('/api/status', base), { signal, cache: 'no-store' }),
        catch: unavailable('merge-queue unreachable')
      })

      if (!response.ok) return yield* unavailable(`merge-queue answered ${response.status}`)()

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: unavailable('merge-queue answer cut short')
      })

      return yield* decodeStatus(text).pipe(
        Effect.mapError(unavailable('merge-queue answer unreadable'))
      )
    }).pipe(
      Effect.timeoutOrElse({
        duration: requestTimeout,
        orElse: () =>
          Effect.fail(new MergeQueueUnavailableError({ message: 'merge-queue timed out' }))
      })
    )
  })

export const MergeQueueLive = Layer.effect(
  MergeQueue,
  Effect.map(mergeQueueUrl, makeMergeQueue)
).pipe(Layer.orDie)
