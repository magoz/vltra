import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'
import { VltraSettings } from './Vltra.ts'

// The user's settings (DESIGN.md "Settings"): the shortcuts and the snooze wake time, one set for
// every device, saved whole. Served at `/api/rpc` by
// `src/server/settings/settings-rpc-handlers.server.ts`.

/** The server did not keep them: `message` is what the user reads. */
export class SettingsRefused extends Schema.TaggedError<SettingsRefused>()('SettingsRefused', {
  message: Schema.String
}) {}

export const SettingsRpcs = RpcGroup.make(
  /** Saves the whole set; answers what is kept. */
  Rpc.make('SaveSettings', {
    payload: VltraSettings,
    success: VltraSettings,
    error: SettingsRefused
  })
)
