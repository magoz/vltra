'use client'

import { useEffect, useRef } from 'react'

// Android's system back (and its back gesture) closes Vltra's overlays before it moves the page:
// Chrome (Android 120+) sends it to the newest `CloseWatcher` instead of a history step. Other
// browsers have no such API, so there back keeps its default; no fake history entries.

/** The part of `CloseWatcher` Vltra uses (TypeScript's DOM types do not have it yet). */
type CloseWatcherLike = {
  readonly addEventListener: (type: 'close', listener: () => void) => void
  readonly destroy: () => void
}

type CloseWatcherClass = new () => CloseWatcherLike

declare global {
  interface Window {
    readonly CloseWatcher?: CloseWatcherClass
  }
}

const closeWatcherClass = (): CloseWatcherClass | undefined =>
  'CloseWatcher' in window ? window.CloseWatcher : undefined

/**
 * While `open`, the system back calls `close` instead of going back in history (where the
 * browser has `CloseWatcher`). A watcher closes once: an overlay that stays open after its back
 * (a step returning to the one before it) needs `open` to drop or the component to remount, so a
 * new watcher takes the next back. The newest watcher gets the back first, so a sheet over an
 * open chat closes before the chat's own history entry is used.
 */
export function useCloseOnBack(open: boolean, close: () => void) {
  const latest = useRef(close)

  useEffect(() => {
    latest.current = close
  })

  useEffect(() => {
    const Watcher = closeWatcherClass()

    if (!open || Watcher === undefined) return

    const watcher = new Watcher()

    watcher.addEventListener('close', () => latest.current())

    return () => watcher.destroy()
  }, [open])
}
