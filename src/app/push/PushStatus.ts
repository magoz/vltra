import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'

/**
 * Where this browser stands with Vltra's notifications (DESIGN.md "Notifications"): it cannot get
 * them (`install`: an iPhone or iPad outside the Home Screen app, where Safari offers none), the
 * user told the browser never to allow them, off, or on as one of the server's devices.
 */
export const PushStatus = UiSchema.TaggedEnum({
  Unsupported: { install: Schema.Boolean },
  Denied: {},
  Off: {},
  On: { deviceID: Schema.String }
})

export type PushStatus = typeof PushStatus.Type
