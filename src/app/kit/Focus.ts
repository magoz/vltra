import { Effect } from 'effect'
import { Component, Mount } from 'effect/ui'

/** Focuses its element once drawn: a step's first field when the step changes in place. */
export const FocusOnMount = Mount.make('FocusOnMount', {}, (node: HTMLElement) =>
  Effect.sync(() => {
    node.focus()

    return Component.noop
  })
)
