'use client'

import { useEffect, useRef } from 'react'
import { inDialog, isLeaderKey } from '@/app/command-keys'
import { useKeymap } from '@/app/use-settings'
import { actionForGoKey } from '@/lib/data/vltra/keymap'
import type { GoAction } from '@/lib/data/vltra/keymap'

// The keys that wait for another (Spacemacs' two leaders, Gmail's "go to"): after the leader
// chord (`⌘;`, `Ctrl+;`), the next key acts as if you were not typing, wherever you are (the
// chat, a field); after `g`, the next key picks a tab. Both wait `pendingTimeout` (OpenCode's and
// GitHub's 1.5 s); Escape cancels; a key that means nothing there is swallowed, never typed. One
// page, one keyboard: the pending key is module state, read by `useKeys` and `forwardChatKeys`.

export const pendingTimeout = 1500

type PendingKind = 'leader' | 'go'

let pending: { readonly kind: PendingKind; readonly until: number } | undefined

/** The key the leader handed to Vltra, on its way through `useKeys`. */
let claimed: Event | undefined

/** The next key belongs to Vltra: as if not typing (`leader`), or a tab key (`go`). */
export const awaitNextKey = (kind: PendingKind) => {
  pending = { kind, until: Date.now() + pendingTimeout }
}

/** What the next key is awaited for, if anything (within the timeout). */
export const awaitedKey = (): PendingKind | undefined =>
  pending !== undefined && Date.now() < pending.until ? pending.kind : undefined

/** The leader claimed `event`: `useKeys` takes it even while typing. */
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
 * The shell's half of the pending keys: the leader chord, the key after it (claimed, then
 * swallowed once `useKeys` had its say), and the tab key after `g` (`onGo`). Keys from the chat
 * arrive here replayed by `forwardChatKeys`, which hands them over while a key is awaited.
 */
export function useLeaderKeys(onGo: (action: GoAction) => void) {
  const keymap = useKeymap()
  const latest = useRef({ keymap, onGo })

  useEffect(() => {
    latest.current = { keymap, onGo }
  })

  useEffect(() => {
    const onCapture = (event: KeyboardEvent) => {
      if (event.defaultPrevented || inDialog(event)) return

      if (isLeaderKey(event, latest.current.keymap)) {
        swallow(event)
        awaitNextKey('leader')

        return
      }

      const awaited = awaitedKey()

      if (awaited === undefined || modifierKeys.includes(event.key)) return

      if (event.key === 'Escape' || awaited === 'go') {
        const action =
          awaited === 'go' ? actionForGoKey(latest.current.keymap, event.key) : undefined

        clearAwaitedKey()
        swallow(event)

        if (action !== undefined) latest.current.onGo(action)

        return
      }

      // The leader's key: `useKeys` runs it as if not typing; the window swallows it after.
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
