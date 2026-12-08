import { assert, describe, it } from '@effect/vitest'
import { busyMerges, mergesNow } from '#domain/testing/MergesFixtures'
import { Effect } from 'effect'
import { Story } from 'effect/ui/testing'
import { MergesIndicator, MergesIndicatorMessage, MergesRead } from './MergesIndicator.ts'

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
