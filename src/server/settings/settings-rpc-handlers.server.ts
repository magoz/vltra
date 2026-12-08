import { SettingsRefused, SettingsRpcs } from '@/domain/SettingsRpcs'
import { saveSettings } from '@/lib/data/vltra/settings'
import { rpcCall } from '@/server/rpc/rpc-call'

const refused = (message: string) => new SettingsRefused({ message })

/**
 * `SettingsRpcs` on the server: the Effect the Next app's `app/save-settings-action.ts` runs, over
 * the runtime's settings file.
 */
export const SettingsRpcHandlers = SettingsRpcs.toLayer({
  SaveSettings: input => rpcCall('rpc.settings.save', saveSettings(input), refused)
})
