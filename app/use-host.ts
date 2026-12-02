'use client'

import { Option, Schema } from 'effect'
import { createContext, useContext, useEffect, useState } from 'react'
import { HostHeaviest, HostSummary } from '@/lib/data/vltra/types'

const decodeSummary = Schema.decodeUnknownOption(Schema.fromJsonString(HostSummary))

const decodeHeaviest = Schema.decodeUnknownOption(Schema.fromJsonString(HostHeaviest))

/** The kernel's averages move by the second; every 10 s keeps the header honest and cheap. */
const summaryEvery = 10_000

/** The heaviest list walks every process: only while it shows, every 5 s. */
const heaviestEvery = 5_000

/** Reads `url` and decodes it; undefined on any failure (Vltra unreachable, 503 off Linux). */
const load = <A>(url: string, decode: (text: string) => Option.Option<A>) =>
  fetch(url, { cache: 'no-store' })
    .then(response => (response.ok ? response.text() : undefined))
    .then(text => (text === undefined ? undefined : Option.getOrUndefined(decode(text))))
    .catch(() => undefined)

/**
 * The host's load (`GET /api/vltra/host`): on mount, every 10 s while the page shows, and when it
 * shows again. A failed load keeps the last summary; none until one loads (or off Linux).
 */
export function useHost(): HostSummary | undefined {
  const [summary, setSummary] = useState<HostSummary>()

  useEffect(() => {
    let disposed = false

    const refresh = () => {
      if (document.visibilityState !== 'visible') return

      void load('/api/vltra/host', decodeSummary).then(next => {
        if (!disposed && next !== undefined) setSummary(next)
      })
    }

    refresh()

    const timer = setInterval(refresh, summaryEvery)

    document.addEventListener('visibilitychange', refresh)

    return () => {
      disposed = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  return summary
}

/** The heaviest list: none while the first read runs, `unavailable` when it failed. */
export type Heaviest = HostHeaviest | 'unavailable' | undefined

/**
 * The heaviest processes (`GET /api/vltra/host/heaviest`) while `open` (the header's panel, the
 * phone's sheet): read when it opens and every 5 s after; the last list stays meanwhile (a failed
 * refresh keeps it), and is dropped when it closes, so a later open never shows minutes-old
 * processes.
 */
export function useHeaviest(open: boolean): Heaviest {
  const [heaviest, setHeaviest] = useState<Heaviest>()

  useEffect(() => {
    if (!open) return

    let disposed = false

    const refresh = () => {
      void load('/api/vltra/host/heaviest', decodeHeaviest).then(next => {
        if (disposed) return

        setHeaviest(current =>
          next !== undefined ? next : current === undefined ? 'unavailable' : current
        )
      })
    }

    refresh()

    const timer = setInterval(refresh, heaviestEvery)

    return () => {
      disposed = true
      clearInterval(timer)
      setHeaviest(undefined)
    }
  }, [open])

  return heaviest
}

/** The shell's summary for what is inside it (the phone's meters), so the page polls once. */
export const HostContext = createContext<HostSummary | undefined>(undefined)

export const useHostSummary = (): HostSummary | undefined => useContext(HostContext)
