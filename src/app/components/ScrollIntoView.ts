import { Effect } from 'effect'
import { Component, Mount } from 'effect/ui'

/**
 * Brings its element into view (the nearest edge, no jump when it shows already): the keyboard
 * cursor's row or header, as the Next app's `scrollIntoView({ block: 'nearest' })` on it. Placed
 * only on the element the cursor is on, so it runs when the cursor moves there.
 */
export const ScrollIntoView = Mount.make('ScrollIntoView', {}, (node: Element) =>
  Effect.sync(() => {
    node.scrollIntoView({ block: 'nearest' })

    return Component.noop
  })
)
