'use client'

import { useEffect, useRef } from 'react'
import { useKeymap } from '@/app/use-settings'
import { actionForKey } from '@/lib/data/vltra/keymap'
import type { KeyAction } from '@/lib/data/vltra/keymap'

/**
 * The dashboard's keys (desktop). Each page binds its own actions; the shell binds the tabs, `new`,
 * `help` and `Escape` (`⌘K` and `⌘/` are the shell's own listeners). An action's key is the user's
 * (`useKeymap`, Settings); Enter, Escape and the arrows are fixed. Keys pressed in the OpenCode
 * chat that it does not own reach here too (`forwardChatKeys`).
 */
export const fixedKeys = [
  'Enter',
  'Escape',
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight'
] as const

export type FixedKey = (typeof fixedKeys)[number]

/** An action's or fixed key's handler; undefined leaves the key alone (no `preventDefault`). */
export type KeyBindings = { readonly [Name in KeyAction | FixedKey]?: (() => void) | undefined }

const fixedKey = (key: string): FixedKey | undefined => fixedKeys.find(fixed => fixed === key)

const closest = (target: EventTarget | null, selector: string) =>
  target instanceof Element && target.closest(selector) !== null

/** Typing in a field: every key belongs to it. */
const isTyping = (target: EventTarget | null) =>
  (target instanceof HTMLElement && target.isContentEditable) ||
  closest(target, 'input, textarea, select')

/** Enter on a link or button activates it rather than opening the focused card. */
const isControl = (target: EventTarget | null) =>
  closest(target, 'a, button, summary, [role="button"], [role="tab"]')

/** A dialog (the launcher, a confirmation) owns the keyboard while it is open. */
const inDialog = (target: EventTarget | null) =>
  closest(target, '[role="dialog"], [role="alertdialog"]')

/**
 * Listens on the document for the bound keys. Ignores keys with modifiers, inside dialogs, and
 * while typing (except `Escape`); `Enter` on a link or button is left to it.
 */
export function useKeys(bindings: KeyBindings) {
  const keymap = useKeymap()
  const latest = useRef({ bindings, keymap })

  useEffect(() => {
    latest.current = { bindings, keymap }
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return

      if (inDialog(event.target)) return

      const name = fixedKey(event.key) ?? actionForKey(latest.current.keymap, event.key)
      const run = name === undefined ? undefined : latest.current.bindings[name]

      if (run === undefined) return

      if (event.key !== 'Escape' && isTyping(event.target)) return

      if (event.key === 'Enter' && isControl(event.target)) return

      event.preventDefault()
      run()
    }

    document.addEventListener('keydown', onKey)

    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
