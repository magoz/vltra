import { Effect } from 'effect'
import { VltraSettings } from '@/lib/data/vltra/types'
import { Settings } from '@/lib/services/settings/service'

// Settings' shortcuts and snooze wake time (DESIGN.md "Settings"), one set for every device: the
// page reads them with the snapshot and again when it comes back to the front; Settings saves
// them whole.

export const SaveSettingsInput = VltraSettings

export type SaveSettingsInput = typeof SaveSettingsInput.Type

export const loadSettings: Effect.Effect<VltraSettings, never, Settings> = Effect.flatMap(
  Settings,
  settings => settings.current
)

export const saveSettings = (input: SaveSettingsInput) =>
  Effect.flatMap(Settings, settings => settings.save(input))
