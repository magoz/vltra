'use client'

import { Option, Schema } from 'effect'
import { createContext, useContext, useEffect, useState } from 'react'
import { useHostRange } from '@/app/use-host-range'
import { HostSummary, HostUsage } from '@/lib/data/vltra/types'

const decodeSummary = Schema.decodeUnknownOption(Schema.fromJsonString(HostSummary))

const decodeUsage = Schema.decodeUnknownOption(Schema.fromJsonString(HostUsage))

/** The kernel's averages move by the second; every 10 s keeps the header honest and cheap. */
const summaryEvery = 10_000

/** The sampler reads every 10 s: asking more often only gets the same sample. */
const usageEvery = 10_000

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

/** Who uses the host: none while the first read runs, `unavailable` when it failed. */
export type HostUsageState = HostUsage | 'unavailable' | undefined

/**
 * Who uses the host and the graph's range (`GET /api/vltra/host/usage?range=`, the sampler's latest
 * sample; the range from `useHostRange`) while `open` (the header's panel, the phone's sheet): read
 * when it opens, when the range changes and every 10 s after; the last answer stays meanwhile (a
 * failed refresh keeps it), and is dropped when it closes, so a later open never shows minutes-old
 * commands.
 */
export function useHostUsage(open: boolean): HostUsageState {
  const [usage, setUsage] = useState<HostUsageState>()
  const [range] = useHostRange()

  // Dropped on close only: a new range keeps the last answer until its own arrives.
  useEffect(() => {
    if (!open) return

    return () => setUsage(undefined)
  }, [open])

  useEffect(() => {
    if (!open) return

    let disposed = false

    const refresh = () => {
      void load(`/api/vltra/host/usage?range=${range}`, decodeUsage).then(next => {
        if (disposed) return

        setUsage(current =>
          next !== undefined ? next : current === undefined ? 'unavailable' : current
        )
      })
    }

    refresh()

    const timer = setInterval(refresh, usageEvery)

    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [open, range])

  return usage
}

/** The shell's summary for what is inside it (the phone's meters), so the page polls once. */
export const HostContext = createContext<HostSummary | undefined>(undefined)

export const useHostSummary = (): HostSummary | undefined => useContext(HostContext)
