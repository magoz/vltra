import { actionForChord, isAppChord } from '#domain/Keymap'
import type { Keymap } from '#domain/Keymap'

// The keys pressed in the OpenCode chat (a same-origin frame) that are Vltra's: replayed on Vltra's
// document, where the shell's keys hear them (the Next app's `chat-keys.ts`).

/** What a key in the chat is weighed against, as it is at that key. */
export type ChatKeyContext = {
  readonly keymap: Keymap
  /** The installed app's window: `⌘` / `⌃` + a Vltra key is its chord, the digits too. */
  readonly installed: boolean
  readonly mac: boolean
  /** The leader was pressed: the next key is Vltra's, typing or not. */
  readonly leader: boolean
  /** Escape on a subagent returns to its parent inside Rune. */
  readonly descendants: ReadonlyArray<string>
}

/** Typing in a field of the chat (OpenCode's composer, a search box). */
const typingSelector = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/** OpenCode's own overlays (dialogs, menus, pickers) and their keys. */
const overlaySelector = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

const controlSelector = 'a, button, summary, [role="button"], [role="tab"]'

const inTerminal = (doc: Document) => doc.documentElement.hasAttribute('data-terminal')

const scrollKeys: ReadonlyArray<string> = [
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'PageDown',
  'PageUp',
  'Home',
  'End',
  ' '
]

/**
 * Vltra's chords, which win even while typing in the chat: the leader (`⌘G` by default, then any
 * Vltra key), the launcher's (`⌘K`; OpenCode's palette stays on `⌘P` / `⌘⇧P`), the shortcuts'
 * (`⌘/`), and in the installed app `⌘` / `⌃` + a Vltra key (`isAppChord`).
 */
const isVltraChord = (event: KeyboardEvent, context: ChatKeyContext) =>
  actionForChord(context.keymap, event) !== undefined ||
  (context.installed && isAppChord(context.keymap, event, context.mac))

/**
 * `⌘1`–`⌘9` / `Ctrl+1`–`Ctrl+9`: the browser's tabs. OpenCode binds them to its own tab strip,
 * which would move Vltra's one-session chat to another session: kept from it, left to the browser.
 */
export const isBrowserTabKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  !event.shiftKey &&
  /^Digit[1-9]$/.test(event.code)

/**
 * An Escape OpenCode would spend stopping the session (its `prompt.stop`, bound to the composer):
 * pressed in the composer, or with nothing focused, and no overlay of its own open (its dialogs,
 * menus, the composer's suggestion list), which still get theirs. Not while composing (IME).
 */
const isStopEscape = (
  event: KeyboardEvent,
  frameDocument: Document,
  descendants: ReadonlyArray<string>
) => {
  if (event.key !== 'Escape' || event.isComposing) return false

  // Rune draws its overlays on a canvas; its textarea isn't wrapped in a composer element.
  const root = frameDocument.documentElement

  // The target owns the composer before its transcript paints, including on a failed read.
  const route = root.dataset['route']

  if (route) return !root.hasAttribute('data-covered') && !descendants.includes(route)

  if (frameDocument.querySelector(overlaySelector) !== null) return false

  const active = frameDocument.activeElement

  return (
    active === null ||
    active === frameDocument.body ||
    active.closest('[data-component="composer-editor"]') !== null
  )
}

/**
 * Whether a key pressed in the chat stays with it: while typing or in one of its overlays, the
 * scroll keys (they scroll the timeline), `Enter` on a control, and `Escape` (the chat's first;
 * unused, it leaves the chat). Elements come from the frame's realm, so `instanceof` would fail
 * here: selectors only.
 */
export const chatOwnsKey = (
  event: KeyboardEvent,
  active: Element | null,
  context: ChatKeyContext
): boolean => {
  // The key after the leader is Vltra's, typing or not.
  if (isVltraChord(event, context) || context.leader) return false

  if (event.isComposing || event.key === 'Escape' || scrollKeys.includes(event.key)) return true

  if (active === null) return false

  if (active.closest(typingSelector) !== null || active.closest(overlaySelector) !== null) {
    return true
  }

  return event.key === 'Enter' && active.closest(controlSelector) !== null
}

/**
 * Hands the keys pressed in the (same-origin) OpenCode chat that it does not own to Vltra: each is
 * replayed on Vltra's document, where the shell's keys hear it, and when Vltra takes it
 * (`preventDefault`) the chat never does. Listens on the frame's window in the capture phase,
 * ahead of OpenCode's own document listeners (its type-to-focus composer, its keybinds), which
 * never see the browser's tab keys (`isBrowserTabKey`) nor an Escape that would stop the session
 * (`isStopEscape`; OpenCode's Stop button does). An `Escape` the chat leaves unused (back on the
 * window, not `defaultPrevented`) moves focus out of the frame to Vltra, where the next `Escape`
 * closes the session. A cross-origin frame (no `contentDocument`) is left alone. Returns the
 * cleanup; a new document in the frame needs a new call. `context` is read at each key.
 */
export const forwardChatKeys = (
  frame: HTMLIFrameElement,
  context: () => ChatKeyContext
): (() => void) | undefined => {
  const frameWindow = frame.contentWindow
  const frameDocument = frame.contentDocument

  if (frameWindow === null || frameDocument === null) return undefined

  const onKey = (event: KeyboardEvent) => {
    const current = context()
    const root = frameDocument.documentElement

    // Shell controls (Ctrl+C, Ctrl+D, Ctrl+K…) win over installed-app shortcuts.
    if (!current.leader && event.ctrlKey && inTerminal(frameDocument)) return

    // Only while the Find field has focus: Escape closes it and Mod+G steps through matches.
    // The bar can stay visible behind a busy composer, where Escape would stop the turn.
    if (!current.leader && root.hasAttribute('data-find')) {
      const mod = current.mac ? event.metaKey : event.ctrlKey

      if (event.key === 'Escape' || (mod && !event.altKey && event.code === 'KeyG')) return
    }

    // In the installed app there are no browser tabs: the digits are Vltra's (`isVltraChord`).
    if (!current.installed && isBrowserTabKey(event)) {
      event.stopImmediatePropagation()

      return
    }

    // Never a stopped turn by accident: the Escape leaves the chat instead, as an unused one does
    // (the next closes the session). The leader's Escape (cancel) goes on to Vltra below.
    if (!current.leader && isStopEscape(event, frameDocument, current.descendants)) {
      event.preventDefault()
      event.stopImmediatePropagation()
      frame.blur()

      return
    }

    // The question dock takes digits and type-to-answer on the canvas. Unlike a popup,
    // it must not receive Escape above: Rune would dismiss the pending question.
    if (
      (root.hasAttribute('data-covered') || root.hasAttribute('data-question')) &&
      !current.leader &&
      !isVltraChord(event, current)
    )
      return

    if (event.defaultPrevented || chatOwnsKey(event, frameDocument.activeElement, current)) return

    const replay = new KeyboardEvent('keydown', {
      key: event.key,
      code: event.code,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      repeat: event.repeat,
      bubbles: true,
      cancelable: true
    })

    document.dispatchEvent(replay)

    if (!replay.defaultPrevented) return

    event.preventDefault()
    event.stopImmediatePropagation()
  }

  const onUnusedEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return

    if (inTerminal(frameDocument)) return

    event.preventDefault()
    frame.blur()
  }

  frameWindow.addEventListener('keydown', onKey, { capture: true })
  frameWindow.addEventListener('keydown', onUnusedEscape)

  return () => {
    frameWindow.removeEventListener('keydown', onKey, { capture: true })
    frameWindow.removeEventListener('keydown', onUnusedEscape)
  }
}
