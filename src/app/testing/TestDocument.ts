import { assert } from '@effect/vitest'
import { Effect } from 'effect'

// For `*.dom.test.ts` files (jsdom), where a component mounts in a real document and its mounts
// run, which a Play's host only records.

/** Waits until `ready` holds, checking every 5 ms for up to 2 s. */
export const until = (what: string, ready: () => boolean) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 400; tries++) {
      if (ready()) return
      yield* Effect.sleep('5 millis')
    }

    assert.fail(`${what}: not reached in 2 s`)
  })

/** A `<div>` in the document's body to mount into, removed when the scope closes. */
export const container = Effect.acquireRelease(
  Effect.sync(() => document.body.appendChild(document.createElement('div'))),
  element => Effect.sync(() => element.remove())
)

/** jsdom has no popover API: the top layer's show and hide, as no-ops while the scope is open. */
export const popovers = Effect.acquireRelease(
  Effect.sync(() => {
    const proto = HTMLElement.prototype
    const saved = [proto.showPopover, proto.hidePopover] as const

    proto.showPopover = () => undefined
    proto.hidePopover = () => undefined

    return saved
  }),
  ([show, hide]) =>
    Effect.sync(() => {
      HTMLElement.prototype.showPopover = show
      HTMLElement.prototype.hidePopover = hide
    })
)

/**
 * jsdom has no `CSS.escape`: the kit's dialogs build selectors with it. A minimal one (every
 * character but word characters and `-` escaped) while the scope is open, the old `CSS` put back.
 */
export const cssEscape = Effect.acquireRelease(
  Effect.sync(() => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'CSS')

    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      value: { escape: (value: string) => value.replace(/[^\w-]/g, char => `\\${char}`) }
    })

    return saved
  }),
  saved =>
    Effect.sync(() => {
      if (saved === undefined) Reflect.deleteProperty(globalThis, 'CSS')
      else Object.defineProperty(globalThis, 'CSS', saved)
    })
)
