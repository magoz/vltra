'use client'

import { useEffect, useRef } from 'react'
import { isClaimed } from '@/app/leader-keys'
import { useKeymap } from '@/app/use-settings'
import { actionForKey, sessionDigit } from '@/lib/data/vltra/keymap'
import type { KeyAction } from '@/lib/data/vltra/keymap'

/**
 * The dashboard's keys (desktop). Each page binds its own actions; the shell binds the tabs, `new`,
 * `help`, the sessions' `1`–`9` and `Escape` (`⌘K`, `⌘/` and the leader are the shell's own
 * listeners). Every key works on its own when you are not typing; while you type (the chat, a
 * field), only Escape does, and the rest after the leader (`leader-keys.ts`). An action's key is
 * the user's (`useKeymap`, Settings); Enter, Escape, the arrows and `1`–`9` are fixed. Keys
 * pressed in the OpenCode chat that it does not own reach here too (`forwardChatKeys`).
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

/**
 * An action's or fixed key's handler, and `session` for `1`–`9` (the index); undefined leaves the
 * key alone (no `preventDefault`).
 */
export type KeyBindings = {
  readonly [Name in KeyAction | FixedKey]?: (() => void) | undefined
} & { readonly session?: ((index: number) => void) | undefined }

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
 * while typing (except `Escape`) unless the leader claimed the key; `Enter` on a link or button is
 * left to it.
 */
export function useKeys(bindings: KeyBindings) {
  const keymap = useKeymap()
  const latest = useRef({ bindings, keymap })

  useEffect(() => {
    latest.current = { bindings, keymap }
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const claimed = isClaimed(event)

      // With a modifier only as the installed app's chord, which the leader's listener claims.
      if (
        event.defaultPrevented ||
        (!claimed && (event.metaKey || event.ctrlKey || event.altKey))
      ) {
        return
      }

      if (inDialog(event.target)) return

      const { bindings, keymap } = latest.current
      const name = fixedKey(event.key) ?? actionForKey(keymap, event.key)
      const index = sessionDigit(event.key)

      const run =
        name !== undefined
          ? bindings[name]
          : index !== undefined && bindings.session !== undefined
            ? () => bindings.session?.(index)
            : undefined

      if (run === undefined) return

      if (!claimed && event.key !== 'Escape' && isTyping(event.target)) return

      if (!claimed && event.key === 'Enter' && isControl(event.target)) return

      event.preventDefault()
      run()
    }

    document.addEventListener('keydown', onKey)

    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
