import { PushRefused } from '#domain/PushRpcs'
import { Effect, Layer, Option, Queue, Ref, Stream } from 'effect'
import { PushStatus } from '../PushStatus.ts'
import { BrowserPush } from '../services/BrowserPush.ts'

/** What the memory browser answers when Turn on asks for permission. */
export type PermissionAnswer = 'granted' | 'denied' | 'default'

/** A change Settings made, in order. */
export type PushChange =
  | { readonly op: 'turnOn'; readonly publicKey: string }
  | { readonly op: 'turnOff'; readonly deviceID: string }
  | { readonly op: 'test'; readonly deviceID: string }
  | { readonly op: 'removeDevice'; readonly deviceID: string }

/**
 * `BrowserPush` in memory: counts the refreshes; the test offers tapped notifications' pages, sets
 * where this browser stands (`status`, off at first) and what it answers when asked (`answer`);
 * a granted Turn on becomes `device-1`. Records every change; while `refusing` is set, changes
 * fail with it.
 */
export const makeMemoryPush = Effect.gen(function* () {
  const refreshes = yield* Ref.make(0)
  const opened = yield* Queue.unbounded<string>()
  const status = yield* Ref.make<PushStatus>(PushStatus.Off())
  const answer = yield* Ref.make<PermissionAnswer>('granted')
  const changes = yield* Ref.make<ReadonlyArray<PushChange>>([])
  const refusing = yield* Ref.make(Option.none<string>())

  const record = (change: PushChange) =>
    Effect.gen(function* () {
      yield* Ref.update(changes, all => [...all, change])

      const refusal = yield* Ref.get(refusing)

      if (Option.isSome(refusal)) return yield* new PushRefused({ message: refusal.value })
    })

  const layer = Layer.succeed(
    BrowserPush,
    BrowserPush.of({
      status: Ref.get(status),
      refresh: Ref.update(refreshes, count => count + 1),
      turnOn: publicKey =>
        Effect.gen(function* () {
          const answered = yield* Ref.get(answer)

          if (answered !== 'granted') {
            const next = answered === 'denied' ? PushStatus.Denied() : PushStatus.Off()

            yield* Ref.set(status, next)

            return next
          }

          yield* record({ op: 'turnOn', publicKey })

          const on = PushStatus.On({ deviceID: 'device-1' })

          yield* Ref.set(status, on)

          return on
        }),
      turnOff: deviceID =>
        Effect.andThen(Ref.set(status, PushStatus.Off()), record({ op: 'turnOff', deviceID })),
      test: deviceID => record({ op: 'test', deviceID }),
      removeDevice: deviceID => record({ op: 'removeDevice', deviceID }),
      opened: Stream.fromQueue(opened)
    })
  )

  return { layer, refreshes, opened, status, answer, changes, refusing }
})
