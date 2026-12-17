import { chordActions, keyActions } from '#domain/Keymap'
import { VltraSettings } from '#domain/Vltra'
import { Effect, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Command, UiSchema } from 'effect/ui'
import { PushStatus } from '../push/PushStatus.ts'
import { BrowserPush } from '../push/services/BrowserPush.ts'
import { GetNotifications } from '../queries/GetNotifications.ts'
import { GetSettings } from '../queries/GetSettings.ts'
import { Vltra } from '../vltra/services/Vltra.ts'
import { UserSettings } from './services/UserSettings.ts'

// Settings' Schemas and Commands (DESIGN.md "Notifications" and "Settings"), apart from its view
// (`SettingsPage.ts`, a chunk of its own) so the shell provides them without loading it.

export const ShortcutActionSchema = Schema.Literals([...keyActions, ...chordActions])

export const SettingsSection = Schema.Literals([
  'Notifications',
  'Snooze',
  'Keyboard shortcuts',
  'Maintenance'
])

export const SettingsPageEvents = UiSchema.TaggedEnum({
  RequestedBranchCleanup: {},
  /** A toast for the shell to show (a failure, `Test sent`). */
  Toasted: {
    type: Schema.Literals(['message', 'error']),
    title: Schema.String,
    description: Schema.optional(Schema.String)
  },
  /** A shortcut is being recorded: every key is the recorder's (the shell's keys stand down). */
  ChangedRecording: { recording: Schema.Boolean }
})

export const SettingsPageMessage = UiSchema.TaggedEnum({
  PickedSection: { section: SettingsSection },
  ClickedCleanUpOldBranches: {},
  LoadedPush: { status: PushStatus },
  ClickedTurnOn: {},
  TurnedOn: { status: PushStatus },
  FailedTurnOn: { message: Schema.String },
  ClickedTurnOff: {},
  /** Off either way; `problem` when Vltra could not drop the device. */
  TurnedOff: { problem: Schema.NullOr(Schema.String) },
  ClickedTest: {},
  SentTest: {},
  FailedTest: { message: Schema.String },
  ClickedRemoveDevice: { deviceID: Schema.String },
  RemovedDevice: {},
  FailedRemoveDevice: { message: Schema.String },
  TypedWakeTime: { text: Schema.String },
  LeftWakeTime: {},
  ClickedRecord: { action: ShortcutActionSchema },
  PressedRecordKey: {
    key: Schema.String,
    code: Schema.String,
    meta: Schema.Boolean,
    ctrl: Schema.Boolean,
    alt: Schema.Boolean
  },
  ClickedReset: { action: ShortcutActionSchema },
  ClickedResetAll: {},
  SavedSettings: {},
  FailedSaveSettings: { message: Schema.String }
})

export type SettingsPageMessage = typeof SettingsPageMessage.Type

/** Where this browser stands (Settings opening), telling Vltra its subscription again. */
export class LoadPush extends Command.Service<LoadPush>()('push/LoadPush', {
  success: SettingsPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const push = yield* BrowserPush

      return () => Effect.map(push.status, status => SettingsPageMessage.LoadedPush({ status }))
    })
  )
}

/**
 * Turn on: asks the browser (first, within the click: Safari asks only then), subscribes and tells
 * Vltra. The devices are read again.
 */
export class TurnPushOn extends Command.Service<TurnPushOn>()('push/TurnPushOn', {
  args: { publicKey: Schema.String },
  success: SettingsPageMessage,
  invalidates: () => [GetNotifications]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const push = yield* BrowserPush

      return ({ publicKey }) =>
        push.turnOn(publicKey).pipe(
          Effect.match({
            onSuccess: status => SettingsPageMessage.TurnedOn({ status }),
            onFailure: ({ message }) => SettingsPageMessage.FailedTurnOn({ message })
          })
        )
    })
  )
}

/** Turn off: this browser's subscription, then its device. */
export class TurnPushOff extends Command.Service<TurnPushOff>()('push/TurnPushOff', {
  args: { deviceID: Schema.String },
  success: SettingsPageMessage,
  invalidates: () => [GetNotifications]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const push = yield* BrowserPush

      return ({ deviceID }) =>
        push.turnOff(deviceID).pipe(
          Effect.match({
            onSuccess: () => SettingsPageMessage.TurnedOff({ problem: null }),
            onFailure: ({ message }) => SettingsPageMessage.TurnedOff({ problem: message })
          })
        )
    })
  )
}

/** Send a test: the notification, to this device. */
export class SendTestPush extends Command.Service<SendTestPush>()('push/SendTestPush', {
  args: { deviceID: Schema.String },
  success: SettingsPageMessage,
  invalidates: () => [GetNotifications]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const push = yield* BrowserPush

      return ({ deviceID }) =>
        push.test(deviceID).pipe(
          Effect.match({
            onSuccess: () => SettingsPageMessage.SentTest(),
            onFailure: ({ message }) => SettingsPageMessage.FailedTest({ message })
          })
        )
    })
  )
}

/** Another device stops getting pushes. */
export class RemovePushDevice extends Command.Service<RemovePushDevice>()('push/RemovePushDevice', {
  args: { deviceID: Schema.String },
  success: SettingsPageMessage,
  invalidates: () => [GetNotifications]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const push = yield* BrowserPush

      return ({ deviceID }) =>
        push.removeDevice(deviceID).pipe(
          Effect.match({
            onSuccess: () => SettingsPageMessage.RemovedDevice(),
            onFailure: ({ message }) => SettingsPageMessage.FailedRemoveDevice({ message })
          })
        )
    })
  )
}

/**
 * Saves the settings whole, for every device: shown at once (an optimistic patch of
 * `GetSettings`, so the shell's keys follow too), put back when the save fails. In order.
 */
export class SaveSettings extends Command.Service<SaveSettings>()('settings/SaveSettings', {
  args: { settings: VltraSettings },
  success: SettingsPageMessage,
  mode: 'queue',
  optimistic: ({ settings }) => [GetSettings.patch({}, () => settings)]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const settings = yield* UserSettings

      return args =>
        settings.save(args.settings).pipe(
          Effect.match({
            onSuccess: () => SettingsPageMessage.SavedSettings(),
            onFailure: ({ message }) => SettingsPageMessage.FailedSaveSettings({ message })
          })
        )
    })
  )
}

/** The wake time this browser kept before settings moved to the server. */
export const legacyWakeTimeKey = 'vltra.snooze.wakeTime'

/**
 * Once per page: a wake time this browser kept for itself moves to the server, unless one is
 * there; the key goes either way. Quiet.
 */
export class MoveLegacyWakeTime extends Command.Service<MoveLegacyWakeTime>()(
  'settings/MoveLegacyWakeTime',
  { invalidates: () => [GetSettings] }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore
      const vltra = yield* Vltra
      const settings = yield* UserSettings

      return () =>
        Effect.gen(function* () {
          const stored = yield* store.get(legacyWakeTimeKey)

          if (stored === undefined) return

          yield* store.remove(legacyWakeTimeKey)

          if (!/^\d{2}:\d{2}$/.test(stored)) return

          const current = yield* vltra.settings

          if (current.wakeTime !== undefined) return

          yield* settings.save({ ...current, wakeTime: stored })
        }).pipe(Effect.ignore)
    })
  )
}
