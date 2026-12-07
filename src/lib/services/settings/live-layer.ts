import { readFile, rename } from 'node:fs/promises'
import { Effect, Layer, Option, Predicate, Ref, Schema, Semaphore } from 'effect'
import { defaultSettings, VltraSettings } from '@/lib/data/vltra/types'
import { Settings, SettingsStoreError } from '@/lib/services/settings/service'
import { stateFilePath, writeStateFile } from '@/lib/services/state-files'

// The settings file: read once when the runtime starts, kept in memory, rewritten whole on every
// change, one at a time. Missing means the defaults; an unreadable one is kept aside (`.broken`)
// and the defaults start over (losing it costs re-picking the shortcuts and the wake time).

/** `VLTRA_SETTINGS_FILE`, else `$XDG_STATE_HOME/vltra/settings.json` (`.dev` under `next dev`). */
export const settingsFilePath = stateFilePath('VLTRA_SETTINGS_FILE', 'settings')

const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(VltraSettings))

const messageOf = (cause: unknown) =>
  Predicate.isError(cause) ? cause.message : 'settings file failed'

const isMissing = (cause: unknown) =>
  Predicate.hasProperty(cause, 'code') && cause.code === 'ENOENT'

const startOver = (file: string, reason: string) =>
  Effect.logError('Settings file unusable; starting over with the defaults', file, reason).pipe(
    Effect.as(Option.none<VltraSettings>())
  )

const readSettingsFile = (file: string): Effect.Effect<Option.Option<VltraSettings>> =>
  Effect.tryPromise({ try: () => readFile(file, 'utf8'), catch: cause => cause }).pipe(
    Effect.matchEffect({
      onFailure: cause =>
        isMissing(cause) ? Effect.succeedNone : startOver(file, messageOf(cause)),
      onSuccess: text =>
        decodeFile(text).pipe(
          Effect.map(Option.some),
          Effect.catch(error =>
            Effect.tryPromise(() => rename(file, `${file}.broken`)).pipe(
              Effect.ignore,
              Effect.andThen(startOver(file, error.message))
            )
          )
        )
    })
  )

/** The settings service over `file`. */
export const makeSettings = (file: string) =>
  Effect.gen(function* () {
    const existing = yield* readSettingsFile(file)
    const state = yield* Ref.make(Option.getOrElse(existing, () => defaultSettings))
    const lock = yield* Semaphore.make(1)

    return Settings.of({
      current: Ref.get(state),
      save: settings =>
        lock.withPermits(1)(
          Ref.set(state, settings).pipe(
            Effect.andThen(
              Effect.tryPromise({
                try: () => writeStateFile(file, settings),
                catch: cause => new SettingsStoreError({ message: messageOf(cause) })
              })
            ),
            Effect.as(settings)
          )
        )
    })
  })

export const SettingsLive = Layer.effect(
  Settings,
  Effect.gen(function* () {
    return yield* makeSettings(yield* settingsFilePath)
  }).pipe(Effect.orDie)
)
