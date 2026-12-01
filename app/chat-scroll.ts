'use client'

/**
 * OpenCode's conversation viewport (v2.2 `session/timeline/virtualizer.tsx`, a `ScrollView` from
 * its `ui` package): the root carries the slot, its first child scrolls. Nested scroll views (code
 * blocks) sit further down, so the child combinator keeps them out.
 */
const timelineSelector = '[data-slot="session-timeline-scroll"] > .scroll-view__viewport'

/**
 * Scrolls the chat's conversation half a page up (`-1`) or down (`1`), vim's `⌃U` / `⌃D`. A wheel
 * event first, so OpenCode takes it for the user's scroll (going up, it stops following a reply
 * as it streams). False when there is none (still loading, a cross-origin frame).
 */
export const scrollChat = (frame: HTMLIFrameElement, direction: 1 | -1): boolean => {
  const viewport = frame.contentDocument?.querySelector<HTMLElement>(timelineSelector)

  if (viewport === null || viewport === undefined) return false

  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: direction * 100, bubbles: true }))
  viewport.scrollBy({ top: (direction * viewport.clientHeight) / 2 })

  return true
}
