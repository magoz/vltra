import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { RpcTest } from 'effect/rpc'
import { PushRefused, PushRpcs } from '@/domain/PushRpcs'
import { makeFakePush } from '@/lib/services/push/testing/fake-push'
import { PushRpcHandlers } from '@/server/push/push-rpc-handlers.server'

// The push RPCs in-process (`RpcTest`) over the fake push (no file, no network).

describe('PushRpcs', () => {
  it.effect('saves this browser as a device and answers it', () =>
    Effect.gen(function* () {
      const push = yield* makeFakePush()

      const client = yield* RpcTest.makeClient(PushRpcs).pipe(
        Effect.provide(PushRpcHandlers.pipe(Layer.provide(push.layer)))
      )

      const subscription = {
        endpoint: 'https://push.example/abc',
        keys: { p256dh: 'p256dh', auth: 'auth' }
      }

      expect(yield* client.SavePushDevice({ subscription, label: 'Mac · Chrome' })).toEqual({
        id: 'https://push.example/abc',
        label: 'Mac · Chrome',
        createdAt: 0
      })
    }).pipe(Effect.scoped)
  )

  it.effect('tests a device, removes it, and refuses one it does not know', () =>
    Effect.gen(function* () {
      const device = { id: 'https://push.example/abc', label: 'Mac · Chrome', createdAt: 0 }
      const push = yield* makeFakePush([device])

      const client = yield* RpcTest.makeClient(PushRpcs).pipe(
        Effect.provide(PushRpcHandlers.pipe(Layer.provide(push.layer)))
      )

      yield* client.TestPush({ deviceID: device.id })
      expect((yield* push.sent).map(sent => sent.to)).toEqual([device.id])

      yield* client.RemovePushDevice({ deviceID: device.id })

      const refused = yield* Effect.flip(client.TestPush({ deviceID: device.id }))

      expect(refused).toEqual(
        new PushRefused({ message: 'This device no longer gets notifications' })
      )
    }).pipe(Effect.scoped)
  )
})
