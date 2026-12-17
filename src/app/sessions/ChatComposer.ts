import { isHoldingFocus, releaseFocus } from './KeyboardFocus.ts'

// The chat's composer (OpenCode's prompt editor): `i` puts the caret there, and a chat that loads
// focuses it once (the Next app's `chat-composer.ts`).

/** OpenCode's prompt editor (v2.0.20 `composer/editor/editor.tsx`), a contenteditable. */
const composerSelector = '[data-component="composer-editor"][contenteditable="true"]'

/** How long a new chat may take to show its composer before the auto-focus gives up. */
const composerWait = 15_000

const composerOf = (frame: HTMLIFrameElement): HTMLElement | undefined =>
  frame.contentDocument?.querySelector<HTMLElement>(composerSelector) ?? undefined

/** Puts the caret at the end of the chat's composer, as OpenCode's own type-to-focus does. */
export const focusComposer = (frame: HTMLIFrameElement): boolean => {
  const composer = composerOf(frame)
  const frameWindow = frame.contentWindow

  if (composer === undefined || frameWindow === null) return false

  releaseFocus()
  frameWindow.focus()
  composer.focus()

  const selection = frameWindow.getSelection()

  if (selection !== null) {
    selection.selectAllChildren(composer)
    selection.collapseToEnd()
  }

  return true
}

/**
 * Whether opening a chat may take the keyboard: a desktop (a fine pointer; on a phone it would
 * pop the keyboard up), not opened from the keyboard (`isHoldingFocus`), and Vltra itself is not
 * busy with it (a field, a dialog).
 */
export const mayAutoFocus = (requested = false) => {
  if ((!requested && !window.matchMedia('(pointer: fine)').matches) || isHoldingFocus())
    return false

  const active = document.activeElement

  return (
    active?.closest('input, textarea, select, [contenteditable="true"]') == null &&
    document.querySelector(':is([role="dialog"], [role="alertdialog"]):not([data-closed])') === null
  )
}

/**
 * Focuses the composer of a chat that just loaded once it shows (OpenCode renders it after its own
 * data loads). After a move to another session, `replacing`: the composer on screen is the last
 * session's, so it waits for the new one. Gives up after `composerWait`. Returns the cleanup.
 */
export const autoFocusComposer = (frame: HTMLIFrameElement, replacing: boolean): (() => void) => {
  const frameDocument = frame.contentDocument

  if (frameDocument === null) return () => undefined

  const stale = replacing ? composerOf(frame) : undefined

  const settle = () => {
    const composer = composerOf(frame)

    if (composer === undefined || composer === stale) return false

    if (mayAutoFocus()) focusComposer(frame)

    return true
  }

  if (settle()) return () => undefined

  const observer = new MutationObserver(() => {
    if (settle()) stop()
  })

  const timeout = window.setTimeout(() => stop(), composerWait)

  const stop = () => {
    observer.disconnect()
    window.clearTimeout(timeout)
  }

  observer.observe(frameDocument, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['contenteditable']
  })

  return stop
}
