import { Effect, Layer, PubSub, Ref, Stream } from 'effect'
import { Page } from '../Page.ts'

/** `Page` in memory: counts reloads, says `busy` as set, and relays the test's storage changes. */
export const makeMemoryPage = Effect.gen(function* () {
  const reloads = yield* Ref.make(0)
  const busy = yield* Ref.make(false)
  const changes = yield* PubSub.unbounded<{ readonly key: string; readonly value: string | null }>()
  const focus = yield* PubSub.unbounded<boolean>()
  const copied = yield* Ref.make<ReadonlyArray<string>>([])

  const layer = Layer.succeed(
    Page,
    Page.of({
      reload: Ref.update(reloads, count => count + 1),
      busy: Ref.get(busy),
      storageChanges: key =>
        Stream.fromPubSub(changes).pipe(
          Stream.filter(change => change.key === key),
          Stream.map(change => change.value)
        ),
      controlFocus: Stream.fromPubSub(focus),
      copyLink: path => Ref.update(copied, links => [...links, path])
    })
  )

  return {
    layer,
    reloads,
    busy,
    /** The links copied, as paths. */
    copied,
    /** Another tab stores `value` under `key`. */
    store: (key: string, value: string | null) => PubSub.publish(changes, { key, value }),
    /** The keyboard's focus moves onto a control (`true`) or off one. */
    focusControl: (onControl: boolean) => PubSub.publish(focus, onControl)
  }
})
