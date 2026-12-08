import { SettingsRefused, SettingsRpcs } from '#domain/SettingsRpcs'
import type { VltraSettings } from '#domain/Vltra'
import { Context, Effect, Layer, Predicate } from 'effect'
import { RpcClient } from 'effect/rpc'
import { AppRpcClient } from '../../rpc/AppRpcClient.ts'

/**
 * The user's settings written (DESIGN.md "Settings"): the shortcuts and the snooze wake time, one
 * set for every device, saved whole. A failure is a `SettingsRefused` with the words the user
 * reads; a lost call says so in the same shape.
 */
export class UserSettings extends Context.Service<
  UserSettings,
  {
    /** Saves the whole set: what is kept. */
    readonly save: (settings: VltraSettings) => Effect.Effect<VltraSettings, SettingsRefused>
  }
>()('settings/UserSettings') {
  /** Over `SettingsRpcs` on the protocol the entry module provides (`AppRpcClient`). */
  static readonly layerRpc = Layer.effect(
    UserSettings,
    Effect.gen(function* () {
      const client = yield* RpcClient.make(SettingsRpcs)
      const { guard } = yield* AppRpcClient

      return UserSettings.of({
        save: settings =>
          guard(client.SaveSettings(settings)).pipe(
            Effect.mapError(error =>
              Predicate.isTagged(error, 'SettingsRefused')
                ? error
                : new SettingsRefused({ message: 'Vltra did not answer' })
            )
          )
      })
    })
  )
}
