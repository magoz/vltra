import { busyMerges, mergesNow } from '#domain/testing/MergesFixtures'
import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { BrowserHost } from 'effect/ui/html'
import { container, cssEscape, popovers, until } from '../testing/TestDocument.ts'
import { MergesIndicator, MergesRead } from './MergesIndicator.ts'

// The reading's popover in a real document, where its focus mounts run (a Play's host only records
// them): a press moves the focus inside. (The focus coming back on Escape does not open it again:
// `MergesIndicator.story.test.ts`; jsdom does not move it back.)

const popup = () => document.querySelector('[data-slot="merges-popover"]')

describe('the Merges reading', () => {
  it.live('a press moves the focus inside', () =>
    Effect.gen(function* () {
      yield* popovers
      yield* cssEscape
      // Unmounting an open dialog schedules focus restoration. Keep CSS.escape for that frame.
      yield* Effect.addFinalizer(() =>
        Effect.promise(
          () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))
        )
      )

      const root = yield* container

      yield* BrowserHost.mountEffect(
        MergesIndicator,
        { read: MergesRead.Shown({ merges: busyMerges }), now: mergesNow },
        root
      )
      yield* until('mounted', () => root.querySelector('button') !== null)

      const trigger = root.querySelector('button')

      assert.isNotNull(trigger)
      // A press, as a browser makes it: the button takes the focus (no ring), then the click.
      trigger.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' })
      )
      trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      trigger.focus()
      trigger.click()
      yield* until('open, the focus inside', () => {
        const inside = popup()

        return inside !== null && inside.contains(document.activeElement)
      })
    }).pipe(Effect.scoped)
  )
})
