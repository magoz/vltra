import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'
import { PushDevice } from './Vltra.ts'

// This browser's notifications (DESIGN.md "Notifications"): the device the server keeps for its
// push subscription, a test push, a device removed. Served at `/api/rpc` by
// `src/server/push/push-rpc-handlers.server.ts`.

const Key = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200))

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it (the parts sent with). */
export const BrowserSubscription = Schema.Struct({
  endpoint: Schema.String.check(Schema.isStartingWith('https://'), Schema.isMaxLength(2048)),
  keys: Schema.Struct({ p256dh: Key, auth: Key })
})

export type BrowserSubscription = typeof BrowserSubscription.Type

const Label = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100))

/** Turns a browser on, or refreshes its subscription: `label` names it (`Mac · Chrome`). */
export const SavePushDeviceInput = Schema.Struct({
  subscription: BrowserSubscription,
  label: Label
})

export type SavePushDeviceInput = typeof SavePushDeviceInput.Type

const DeviceID = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(100))

/** One device the server pushes to (this browser, or another from Settings' list). */
export const PushDeviceInput = Schema.Struct({ deviceID: DeviceID })

export type PushDeviceInput = typeof PushDeviceInput.Type

/** The server did not make the change: `message` is what the user reads. */
export class PushRefused extends Schema.TaggedError<PushRefused>()('PushRefused', {
  message: Schema.String
}) {}

export const PushRpcs = RpcGroup.make(
  Rpc.make('SavePushDevice', {
    payload: SavePushDeviceInput,
    success: PushDevice,
    error: PushRefused
  }),
  /** Stops pushing to a device. */
  Rpc.make('RemovePushDevice', { payload: PushDeviceInput, error: PushRefused }),
  /** Sends a device the test notification. */
  Rpc.make('TestPush', { payload: PushDeviceInput, error: PushRefused })
)
