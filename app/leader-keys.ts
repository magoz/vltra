'use client'

import { useEffect, useRef } from 'react'
import { inDialog, isLeaderKey } from '@/app/command-keys'
import { isInstalledApp, isMac } from '@/app/installed-app'
import { useKeymap } from '@/app/use-settings'
import { isAppChord } from '@/lib/data/vltra/keymap'

// The leader (`⌘G` / `⌃G`, `Ctrl+G` off the Mac): the next key is Vltra's, wherever you are (the
// chat, a field). It waits `pendingTimeout` (OpenCode's and GitHub's 1.5 s); Escape cancels; a key
// that means nothing is swallowed, never typed. One page, one keyboard: the pending key is module
// state, read by `useKeys` and `forwardChatKeys`.

export const pendingTimeout = 1500

type PendingKind = 'leader'

let pending: { readonly kind: PendingKind; readonly until: number } | undefined

/** The key the leader handed to Vltra, on its way through `useKeys`. */
let claimed: Event | undefined

/** The next key belongs to Vltra (`useKeys` runs it). */
export const awaitNextKey = (kind: PendingKind) => {
  pending = { kind, until: Date.now() + pendingTimeout }
}

/** What the next key is awaited for, if anything (within the timeout). */
export const awaitedKey = (): PendingKind | undefined =>
  pending !== undefined && Date.now() < pending.until ? pending.kind : undefined

/** The leader claimed `event`: `useKeys` runs its action, typing or not. */
export const isClaimed = (event: Event): boolean => event === claimed

export const clearAwaitedKey = () => {
  pending = undefined
  claimed = undefined
}

const modifierKeys: ReadonlyArray<string> = ['Shift', 'Meta', 'Control', 'Alt', 'CapsLock']

const swallow = (event: KeyboardEvent) => {
  event.preventDefault()
  event.stopImmediatePropagation()
}

/**
 * The shell's half of the leader: the chord, then the key after it (claimed, then swallowed once
 * `useKeys` had its say). Keys from the chat arrive here replayed by `forwardChatKeys`, which hands
 * them over while a key is awaited.
 */
export function useLeaderKeys() {
  const keymap = useKeymap()
  const latest = useRef({ keymap })

  useEffect(() => {
    latest.current = { keymap }
  })

  useEffect(() => {
    const onCapture = (event: KeyboardEvent) => {
      if (event.defaultPrevented || inDialog(event)) return

      if (isLeaderKey(event, latest.current.keymap)) {
        swallow(event)
        awaitNextKey('leader')

        return
      }

      // The installed app: `⌘` / `⌃` + the key, as the leader then the key.
      if (isInstalledApp() && isAppChord(latest.current.keymap, event, isMac())) {
        pending = undefined
        claimed = event

        return
      }

      if (awaitedKey() === undefined || modifierKeys.includes(event.key)) return

      if (event.key === 'Escape') {
        clearAwaitedKey()
        swallow(event)

        return
      }

      // The leader's key: `useKeys` runs it; the window swallows it after.
      pending = undefined
      claimed = event
    }

    const onBubble = (event: KeyboardEvent) => {
      if (event !== claimed) return

      claimed = undefined
      event.preventDefault()
    }

    document.addEventListener('keydown', onCapture, { capture: true })
    window.addEventListener('keydown', onBubble)

    return () => {
      document.removeEventListener('keydown', onCapture, { capture: true })
      window.removeEventListener('keydown', onBubble)
      clearAwaitedKey()
    }
  }, [])
}
