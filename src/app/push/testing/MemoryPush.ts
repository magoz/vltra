import { Effect, Layer, Queue, Ref, Stream } from 'effect'
import { BrowserPush } from '../services/BrowserPush.ts'

/** `BrowserPush` in memory: counts the refreshes; the test offers tapped notifications' pages. */
export const makeMemoryPush = Effect.gen(function* () {
  const refreshes = yield* Ref.make(0)
  const opened = yield* Queue.unbounded<string>()

  const layer = Layer.succeed(
    BrowserPush,
    BrowserPush.of({
      refresh: Ref.update(refreshes, count => count + 1),
      opened: Stream.fromQueue(opened)
    })
  )

  return { layer, refreshes, opened }
})
