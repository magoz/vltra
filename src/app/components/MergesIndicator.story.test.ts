import { assert, describe, it } from '@effect/vitest'
import { busyMerges, mergesNow } from '#domain/testing/MergesFixtures'
import { MergeQueueUnreachable } from '#domain/Merges'
import { Cause, Effect } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Story } from 'effect/ui/testing'
import { VltraDisconnected } from '../vltra/services/Vltra.ts'
import {
  MergesIndicator,
  MergesIndicatorMessage,
  MergesRead,
  mergesRead
} from './MergesIndicator.ts'

// The keyboard's focus arriving on the reading opens the popover; the focus the popover gives back
// as it closes (Escape, its close, Android's back) does not open it again.

const props = { read: MergesRead.Shown({ merges: busyMerges }), now: mergesNow }

const focused = (focusVisible: boolean) => MergesIndicatorMessage.FocusedReading({ focusVisible })

const closed = (reason: 'escape-key' | 'outside-press' | 'close-watcher') =>
  MergesIndicatorMessage.RequestedClosePanel({ reason })

describe('MergesIndicator', () => {
  it.effect("opens on the keyboard's focus, not a press's", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MergesIndicator, props)

      s.send(focused(false))
      assert.isFalse(s.model.open)

      s.send(focused(true))
      assert.isTrue(s.model.open)
    })
  )

  it.effect('the focus given back as it closes leaves it closed; the next focus opens it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MergesIndicator, props)

      for (const reason of ['escape-key', 'close-watcher'] as const) {
        s.send(focused(true))
        s.send(closed(reason))
        s.send(focused(true))
        assert.isFalse(s.model.open, reason)

        s.send(focused(true))
        assert.isTrue(s.model.open, reason)
        s.send(closed('outside-press'))
      }

      // Closed by a press outside: the focus went there, the next focus on the reading opens it.
      s.send(focused(true))
      assert.isTrue(s.model.open)
    })
  )
})

describe('MergesIndicator, the focus given back', () => {
  it.effect('lasts until the reading loses the focus or a moment passes', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MergesIndicator, props)

      s.send(focused(true))
      s.send(closed('escape-key'))
      s.send(MergesIndicatorMessage.BlurredReading())
      s.send(focused(true))
      assert.isTrue(s.model.open, 'after a blur')

      s.send(closed('escape-key'))
      s.send(MergesIndicatorMessage.ElapsedReturn())
      s.send(focused(true))
      assert.isTrue(s.model.open, 'after the moment')
    })
  )
})

describe('mergesRead', () => {
  it("says merge-queue is unreachable only when Vltra's server said so", () => {
    const failed = (error: VltraDisconnected | MergeQueueUnreachable) =>
      mergesRead(AsyncResult.failure(Cause.fail(error)))

    assert.deepStrictEqual(
      failed(new MergeQueueUnreachable({ reason: 'merge-queue unreachable' })),
      MergesRead.Unreachable()
    )
    // Vltra's own server not answering: the header's connection says it, not the reading.
    assert.isUndefined(failed(new VltraDisconnected({ reason: 'Failed to fetch' })))
    assert.isUndefined(mergesRead(AsyncResult.initial()))
    assert.deepStrictEqual(
      mergesRead(AsyncResult.success(busyMerges)),
      MergesRead.Shown({ merges: busyMerges })
    )
  })
})
