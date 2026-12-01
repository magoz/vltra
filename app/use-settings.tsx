'use client'

import { Option, Predicate, Schema } from 'effect'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { settled, useVltraActions } from '@/app/vltra-actions'
import { defaultKeymap, resolveKeymap } from '@/lib/data/vltra/keymap'
import type { Keymap } from '@/lib/data/vltra/keymap'
import { defaultSettings, VltraSettings } from '@/lib/data/vltra/types'

// The user's settings (shortcuts, snooze wake time), one set for every device: seeded with the
// page, read again whenever it comes back to the front (another device may have changed them),
// saved whole through the server action, at once here and put back if the save fails.

export type SettingsValue = {
  readonly settings: VltraSettings
  /** The shortcuts: the defaults with the saved overrides. */
  readonly keymap: Keymap
  readonly save: (next: VltraSettings) => void
}

/** Outside the dashboard (a card's test): the defaults, nothing saved. */
const fallback: SettingsValue = {
  settings: defaultSettings,
  keymap: defaultKeymap,
  save: () => undefined
}

const SettingsContext = createContext<SettingsValue>(fallback)

export const useSettings = (): SettingsValue => useContext(SettingsContext)

export const useKeymap = (): Keymap => useContext(SettingsContext).keymap

const decodeSettings = Schema.decodeUnknownOption(VltraSettings)

/** The wake time this browser kept before settings moved to the server. */
const legacyWakeTimeKey = 'vltra.snooze.wakeTime'

const takeLegacyWakeTime = (): string | undefined => {
  try {
    const stored = window.localStorage.getItem(legacyWakeTimeKey) ?? undefined

    window.localStorage.removeItem(legacyWakeTimeKey)

    return stored !== undefined && /^\d{2}:\d{2}$/.test(stored) ? stored : undefined
  } catch {
    return undefined
  }
}

const fetchSettings = async (): Promise<VltraSettings | undefined> => {
  const response = await fetch('/api/vltra/settings', { cache: 'no-store' })

  if (!response.ok) return undefined

  return Option.getOrUndefined(decodeSettings(await response.json()))
}

export function SettingsProvider({
  initial,
  children
}: {
  readonly initial: VltraSettings
  readonly children: ReactNode
}) {
  const actions = useVltraActions()
  const [settings, setSettings] = useState(initial)
  const latest = useRef(settings)

  useEffect(() => {
    latest.current = settings
  })

  const save = useCallback(
    (next: VltraSettings) => {
      const previous = latest.current

      setSettings(next)

      void settled(actions.saveSettings(next)).then(result => {
        if (!Predicate.isTagged(result, 'Error')) return

        setSettings(previous)
        toast.error(`Could not save the settings: ${result.message}`)
      })
    },
    [actions]
  )

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return

      fetchSettings().then(
        fresh => {
          if (fresh !== undefined) setSettings(fresh)
        },
        () => undefined
      )
    }

    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)

    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  // Once: a wake time this browser kept for itself moves to the server, unless one is there.
  useEffect(() => {
    const legacy = takeLegacyWakeTime()

    if (legacy !== undefined && latest.current.wakeTime === undefined) {
      save({ ...latest.current, wakeTime: legacy })
    }
  }, [save])

  const value = useMemo(
    () => ({ settings, keymap: resolveKeymap(settings.keymap), save }),
    [settings, save]
  )

  return <SettingsContext value={value}>{children}</SettingsContext>
}
