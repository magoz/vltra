'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { defaultHostRange, hostRangeParam } from '@/lib/data/vltra/host-history'
import type { HostRange } from '@/lib/data/vltra/types'

// The host panel graph's range (`10m`, `30m`, `1h`, `24h`), kept in this browser: the header's panel and
// the phone's sheet read the same choice.

const key = 'vltra.host.range'

const changed = 'vltra:host-range'

const subscribe = (notify: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === key) notify()
  }

  window.addEventListener('storage', onStorage)
  window.addEventListener(changed, notify)

  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(changed, notify)
  }
}

// Where storage is refused (private mode), the choice lasts until the page reloads.
let memory = ''

const read = () => {
  try {
    return window.localStorage.getItem(key) ?? ''
  } catch {
    return memory
  }
}

/** A stored choice; anything else (none, an old value) the default, 10 minutes. */
const rangeOf = (value: string): HostRange => hostRangeParam(value) ?? defaultHostRange

/** The graph's range and its setter. 10 minutes until one is picked, and on the server. */
export function useHostRange(): readonly [HostRange, (range: HostRange) => void] {
  const range = rangeOf(useSyncExternalStore(subscribe, read, () => ''))

  const pick = useCallback((next: HostRange) => {
    memory = next

    try {
      window.localStorage.setItem(key, next)
    } catch {
      // Storage refused: `memory` holds it.
    }

    window.dispatchEvent(new Event(changed))
  }, [])

  return [range, pick]
}
