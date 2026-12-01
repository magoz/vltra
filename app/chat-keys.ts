'use client'

import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { autoFocusComposer } from '@/app/chat-composer'
import { isHelpKey, isLauncherKey, isLeaderKey } from '@/app/command-keys'
import { isInstalledApp, isMac } from '@/app/installed-app'
import { awaitedKey } from '@/app/leader-keys'
import { useKeymap } from '@/app/use-settings'
import { isAppChord } from '@/lib/data/vltra/keymap'
import type { Keymap } from '@/lib/data/vltra/keymap'

/** Typing in a field of the chat (OpenCode's composer, a search box). */
const typingSelector = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/** OpenCode's own overlays (dialogs, menus, pickers) and their keys. */
const overlaySelector = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

const controlSelector = 'a, button, summary, [role="button"], [role="tab"]'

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
const isVltraChord = (event: KeyboardEvent, keymap: Keymap) =>
  isLeaderKey(event, keymap) ||
  isLauncherKey(event, keymap) ||
  isHelpKey(event, keymap) ||
  (isInstalledApp() && isAppChord(keymap, event, isMac()))

/**
 * `⌘1`–`⌘9` / `Ctrl+1`–`Ctrl+9`: the browser's tabs. OpenCode binds them to its own tab strip,
 * which would move Vltra's one-session chat to another session: kept from it, left to the browser.
 */
const isBrowserTabKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  !event.shiftKey &&
  /^Digit[1-9]$/.test(event.code)

/**
 * An Escape OpenCode would spend stopping the session (its `prompt.stop`, bound to the composer):
 * pressed in the composer, or with nothing focused, and no overlay of its own open (its dialogs,
 * menus, the composer's suggestion list), which still get theirs. Not while composing (IME).
 */
const isStopEscape = (event: KeyboardEvent, frameDocument: Document) => {
  if (event.key !== 'Escape' || event.isComposing) return false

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
  keymap: Keymap
): boolean => {
  // The key after the leader is Vltra's, typing or not.
  if (isVltraChord(event, keymap) || awaitedKey() !== undefined) return false

  if (event.isComposing || event.key === 'Escape' || scrollKeys.includes(event.key)) return true

  if (active === null) return false

  if (active.closest(typingSelector) !== null || active.closest(overlaySelector) !== null) {
    return true
  }

  return event.key === 'Enter' && active.closest(controlSelector) !== null
}

/**
 * Hands the keys pressed in the (same-origin) OpenCode chat that it does not own to Vltra: each
 * is replayed on Vltra's document, where `useKeys` and the launcher's listener see it, and when
 * Vltra takes it (`preventDefault`) the chat never does. Listens on the frame's window in the
 * capture phase, ahead of OpenCode's own document listeners (its type-to-focus composer, its
 * keybinds), which never see the browser's tab keys (`isBrowserTabKey`) nor an Escape that would
 * stop the session (`isStopEscape`; OpenCode's Stop button does). An `Escape` the chat leaves unused (back on the window, not `defaultPrevented`)
 * moves focus out of the frame to Vltra, where the next `Escape` closes the session. A
 * cross-origin frame (no `contentDocument`) is left alone. Returns the cleanup; a new document in
 * the frame needs a new call. `keymap` reads the user's shortcuts as they are at each key.
 */
export function forwardChatKeys(
  frame: HTMLIFrameElement,
  keymap: () => Keymap
): (() => void) | undefined {
  const frameWindow = frame.contentWindow
  const frameDocument = frame.contentDocument

  if (frameWindow === null || frameDocument === null) return undefined

  const onKey = (event: KeyboardEvent) => {
    // In the installed app there are no browser tabs: the digits are Vltra's (`isVltraChord`).
    if (!isInstalledApp() && isBrowserTabKey(event)) {
      event.stopImmediatePropagation()

      return
    }

    // Never a stopped turn by accident: the Escape leaves the chat instead, as an unused one does
    // (the next closes the session). The leader's Escape (cancel) goes on to Vltra below.
    if (awaitedKey() === undefined && isStopEscape(event, frameDocument)) {
      event.preventDefault()
      event.stopImmediatePropagation()
      frame.blur()

      return
    }

    if (event.defaultPrevented || chatOwnsKey(event, frameDocument.activeElement, keymap())) {
      return
    }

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

/**
 * A frame whose document (not the initial `about:blank`) has loaded. Only a same-origin frame can
 * tell; a cross-origin one waits for its next `load`.
 */
const hasLoaded = (frame: HTMLIFrameElement) => {
  const frameDocument = frame.contentDocument

  return (
    frameDocument !== null &&
    frameDocument.readyState === 'complete' &&
    frameDocument.URL !== 'about:blank'
  )
}

/**
 * Whether the chat frame has loaded, with its keys forwarded to Vltra (`forwardChatKeys`) for
 * each document it loads, and its composer focused once, on the first (`autoFocusComposer`). A
 * native `load` listener, plus a check at mount: the frame comes in the server-rendered HTML and
 * can finish loading before hydration, so React's `onLoad` would miss it.
 */
export function useChatFrame(frame: RefObject<HTMLIFrameElement | null>): boolean {
  const [loaded, setLoaded] = useState(false)
  const keymap = useKeymap()
  const latestKeymap = useRef(keymap)

  useEffect(() => {
    latestKeymap.current = keymap
  })

  useEffect(() => {
    const element = frame.current

    if (element === null) return

    let detach: (() => void) | undefined
    let stopFocus: (() => void) | undefined

    const attach = () => {
      setLoaded(true)
      detach?.()
      detach = forwardChatKeys(element, () => latestKeymap.current)
      stopFocus ??= autoFocusComposer(element)
    }

    element.addEventListener('load', attach)

    if (hasLoaded(element)) attach()

    return () => {
      element.removeEventListener('load', attach)
      detach?.()
      stopFocus?.()
    }
  }, [frame])

  return loaded
}
