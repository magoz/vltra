import { Config, Duration, Effect, Layer, Ref, Schema } from 'effect'
import { MergeQueue, MergeQueueUnavailableError } from '@/lib/services/merge-queue/service'
import { readStatus, StatusWire } from '@/lib/services/merge-queue/wire'

/** `merge-queue`'s base URL (`VLTRA_MERGE_QUEUE_URL`), on loopback by default. */
export const mergeQueueUrl = Config.String('VLTRA_MERGE_QUEUE_URL').pipe(
  Config.withDefault('http://127.0.0.1:8321')
)

const requestTimeout = Duration.seconds(10)

const decodeStatus = Schema.decodeUnknownEffect(Schema.fromJsonString(StatusWire))

const unavailable = (message: string) => () => new MergeQueueUnavailableError({ message })

/**
 * Reads `<base>/api/status` on every call (`merge-queue` keeps its own readings). It logs a change,
 * not every read: `merge-queue` becoming unreachable and reachable again, and how many items it
 * left out unread when that changes.
 */
export const makeMergeQueue = (base: string) =>
  Effect.gen(function* () {
    // Up until a read fails: a first failure is a change worth a line.
    const reachable = yield* Ref.make(true)
    const unreadable = yield* Ref.make(0)

    const read = Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: signal => fetch(new URL('/api/status', base), { signal, cache: 'no-store' }),
        catch: unavailable('merge-queue unreachable')
      })

      if (!response.ok) return yield* unavailable(`merge-queue answered ${response.status}`)()

      const text = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: unavailable('merge-queue answer cut short')
      })

      return readStatus(
        yield* decodeStatus(text).pipe(
          Effect.mapError(unavailable('merge-queue answer unreadable'))
        )
      )
    }).pipe(
      Effect.timeoutOrElse({
        duration: requestTimeout,
        orElse: () =>
          Effect.fail(new MergeQueueUnavailableError({ message: 'merge-queue timed out' }))
      })
    )

    return MergeQueue.of({
      status: read.pipe(
        Effect.tapError(error =>
          Effect.flatMap(Ref.getAndSet(reachable, false), was =>
            was ? Effect.logWarning('merge-queue unreachable', error.message) : Effect.void
          )
        ),
        Effect.tap(status =>
          Effect.all([
            Effect.flatMap(Ref.getAndSet(reachable, true), was =>
              was ? Effect.void : Effect.logInfo('merge-queue reachable again')
            ),
            Effect.flatMap(Ref.getAndSet(unreadable, status.unreadable), before =>
              before === status.unreadable
                ? Effect.void
                : status.unreadable === 0
                  ? Effect.logInfo('merge-queue items all readable again')
                  : Effect.logWarning('merge-queue items left out unread', status.unreadable)
            )
          ])
        )
      )
    })
  })

export const MergeQueueLive = Layer.effect(
  MergeQueue,
  Effect.flatMap(mergeQueueUrl, makeMergeQueue)
).pipe(Layer.orDie)
