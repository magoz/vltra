import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'
import { PushDevice } from './Vltra.ts'

// This browser's notifications (DESIGN.md "Notifications"): the device the server keeps for its
// push subscription. Served at `/api/rpc` by `src/server/push/push-rpc-handlers.server.ts`.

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

/** The server did not make the change: `message` is what the user reads. */
export class PushRefused extends Schema.TaggedError<PushRefused>()('PushRefused', {
  message: Schema.String
}) {}

export const PushRpcs = RpcGroup.make(
  Rpc.make('SavePushDevice', {
    payload: SavePushDeviceInput,
    success: PushDevice,
    error: PushRefused
  })
)
