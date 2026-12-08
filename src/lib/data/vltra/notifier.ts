import { Config, Duration, Effect, Layer, Option, Queue, Stream } from 'effect'
import {
  attentionBetween,
  distinctSessions,
  graceFor,
  pushMessage,
  stillNeeded
} from '@/lib/data/vltra/notify'
import type { Attention, Notice } from '@/lib/data/vltra/notify'
import { VltraStore } from '@/lib/data/vltra/store'
import { OpenCodeUnavailableError } from '@/lib/services/opencode/errors'
import { Push } from '@/lib/services/push/service'

/** Notices that come due within this of the first go out with it, as one push. */
const burstWindow = Duration.seconds(5)

/** Waits out the grace period, then reads the vltra again: a notice if it still needs me. */
const afterGrace = (attention: Attention): Stream.Stream<Notice, never, VltraStore> =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* Effect.sleep(graceFor(attention))

      const notice = stillNeeded(attention, yield* (yield* VltraStore).snapshot)

      return notice === undefined ? Stream.empty : Stream.make(notice)
    })
  )

/**
 * The notifier (DESIGN.md "Notifications"): every pair of consecutive snapshots gives the sessions
 * that started needing me; each is checked again after its grace period, and those still needing me
 * are pushed to every device, one push per burst. In memory only: a restart forgets pending checks
 * (and the first snapshot is the baseline), so it can miss, never repeat, a few seconds' worth.
 */
export const notifyAttention = Effect.gen(function* () {
  const store = yield* VltraStore
  const push = yield* Push
  const due = yield* Queue.unbounded<Notice>()

  yield* store.snapshots.pipe(
    Stream.zipWithPrevious,
    Stream.flatMap(([previous, next]) =>
      Option.match(previous, {
        onNone: () => Stream.empty,
        onSome: before => Stream.fromIterable(attentionBetween(before, next))
      })
    ),
    Stream.flatMap(afterGrace, { concurrency: 'unbounded' }),
    Stream.runForEach(notice => Queue.offer(due, notice)),
    Effect.forkScoped
  )

  // The first notice due opens a burst; whatever comes due within the window joins it.
  return yield* Effect.forever(
    Effect.gen(function* () {
      const first = yield* Queue.takeAll(due)

      yield* Effect.sleep(burstWindow)

      const message = pushMessage(distinctSessions([...first, ...(yield* Queue.clear(due))]))

      if (message !== undefined) yield* push.broadcast(message)
    })
  )
})

/**
 * `VLTRA_NOTIFY`: `on` (the default) or `off`. Off while a second instance runs beside the live one
 * against the same OpenCode, so every attention goes out once (plans/effect-ui-port.md, phase 4).
 */
export const notifySwitch = Config.Literals(['on', 'off'], 'VLTRA_NOTIFY').pipe(
  Config.withDefault('on')
)

/** Forks the notifier for the lifetime of the runtime, unless `VLTRA_NOTIFY=off`. */
export const NotifierLive = Layer.unwrap(
  Effect.gen(function* () {
    if ((yield* notifySwitch) === 'off') {
      yield* Effect.logInfo('Notifications off (VLTRA_NOTIFY=off)')

      return Layer.empty
    }

    return Layer.effectDiscard(
      Effect.forkScoped(
        notifyAttention.pipe(Effect.tapCause(cause => Effect.logError('Notifier stopped', cause)))
      )
    )
  }).pipe(
    Effect.mapError(
      error => new OpenCodeUnavailableError({ message: `Invalid configuration: ${error.message}` })
    )
  )
)
