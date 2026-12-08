'use client'

import { useCallback } from 'react'
import { defaultWakeTime, formatWakeTime, parseWakeTime } from '@/domain/SnoozeTime'
import type { WakeTime } from '@/domain/SnoozeTime'
import { useSettings } from '@/app/use-settings'

// The time of day snoozes end (Settings), one for every device (the settings file): it only
// shapes the times the snooze menu offers, which the server stores as plain instants.

/** The wake time and a setter; the default (09:00) until one is saved. */
export function useWakeTime(): readonly [WakeTime, (time: WakeTime) => void] {
  const { settings, save } = useSettings()
  const stored = settings.wakeTime === undefined ? undefined : parseWakeTime(settings.wakeTime)

  const setTime = useCallback(
    (next: WakeTime) => save({ ...settings, wakeTime: formatWakeTime(next) }),
    [settings, save]
  )

  return [stored ?? defaultWakeTime, setTime]
}
