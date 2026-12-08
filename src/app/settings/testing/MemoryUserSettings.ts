import { SettingsRefused } from '#domain/SettingsRpcs'
import type { VltraSettings } from '#domain/Vltra'
import { Effect, Layer, Option, Ref } from 'effect'
import type { MemoryVltra } from '../../vltra/testing/MemoryVltra.ts'
import { UserSettings } from '../services/UserSettings.ts'

/**
 * `UserSettings` in memory, over the memory Vltra's settings (what its reads answer): records each
 * save and keeps it; while `refusing` is set, refuses with it and keeps nothing.
 */
export const makeMemoryUserSettings = (vltra: MemoryVltra) =>
  Effect.gen(function* () {
    const saves = yield* Ref.make<ReadonlyArray<VltraSettings>>([])
    const refusing = yield* Ref.make(Option.none<string>())

    const layer = Layer.succeed(
      UserSettings,
      UserSettings.of({
        save: settings =>
          Effect.gen(function* () {
            yield* Ref.update(saves, all => [...all, settings])

            const refusal = yield* Ref.get(refusing)

            if (Option.isSome(refusal)) {
              return yield* new SettingsRefused({ message: refusal.value })
            }

            yield* Ref.set(vltra.settings, settings)

            return settings
          })
      })
    )

    return { layer, saves, refusing }
  })
