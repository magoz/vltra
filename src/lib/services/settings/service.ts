import { Context, Schema } from 'effect'
import type { Effect } from 'effect'
import type { VltraSettings } from '@/lib/data/vltra/types'

/** The settings file could not be written (the new settings are kept in memory meanwhile). */
export class SettingsStoreError extends Schema.TaggedError<SettingsStoreError>()(
  'SettingsStoreError',
  { message: Schema.String }
) {}

export type SettingsOperations = {
  readonly current: Effect.Effect<VltraSettings>
  /** Replaces the settings with `settings`, then writes the file; answers what is kept. */
  readonly save: (settings: VltraSettings) => Effect.Effect<VltraSettings, SettingsStoreError>
}

/**
 * The user's settings, one set for every device (shortcuts, the snooze wake time), in Vltra's
 * settings file. Never session state.
 */
export class Settings extends Context.Service<Settings, SettingsOperations>()('@vltra/Settings') {}
