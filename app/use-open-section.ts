'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { agentsSections } from '@/lib/data/vltra/board'
import type { AgentsSection } from '@/lib/data/vltra/board'

// Which of the Agents tab's docked sections is open (at most one), kept in this browser.

const key = 'vltra.agents.section'

const changed = 'vltra:agents-section'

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

const sectionOf = (value: string): AgentsSection | undefined =>
  agentsSections.find(section => section === value)

/**
 * The open section and a toggle: opening one closes the other; toggling the open one closes it.
 * None until one is opened, and while rendering on the server.
 */
export function useOpenSection(): readonly [
  AgentsSection | undefined,
  (section: AgentsSection) => void
] {
  const open = sectionOf(useSyncExternalStore(subscribe, read, () => ''))

  const toggle = useCallback((section: AgentsSection) => {
    memory = read() === section ? '' : section

    try {
      if (memory === '') window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, memory)
    } catch {
      // Storage refused: `memory` holds it.
    }

    window.dispatchEvent(new Event(changed))
  }, [])

  return [open, toggle]
}
