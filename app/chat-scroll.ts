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

/** OpenCode's "Jump to latest" (English UI), shown once the conversation is scrolled up. */
const jumpSelector = 'button[aria-label="Jump to latest"]'

/**
 * Scrolls the chat's conversation to the latest message, vim's `G`, and follows a reply again:
 * OpenCode's own "Jump to latest" when it shows (a click with `detail: 1`, as a mouse's; from the
 * keyboard, `detail: 0`, it would also put the caret in the composer), else to the end, as the
 * user's scroll. False when there is no conversation.
 */
export const scrollChatToEnd = (frame: HTMLIFrameElement): boolean => {
  const frameDocument = frame.contentDocument
  const viewport = frameDocument?.querySelector<HTMLElement>(timelineSelector)

  if (frameDocument === null || frameDocument === undefined) return false

  if (viewport === null || viewport === undefined) return false

  const jump = frameDocument.querySelector<HTMLElement>(jumpSelector)

  if (jump !== null && jump.closest('[inert]') === null) {
    jump.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))

    return true
  }

  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }))
  viewport.scrollTo({ top: viewport.scrollHeight })

  return true
}
