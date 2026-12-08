import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { RpcTest } from 'effect/rpc'
import { SettingsRpcs } from '@/domain/SettingsRpcs'
import { makeSettings } from '@/lib/services/settings/live-layer'
import { Settings } from '@/lib/services/settings/service'
import { SettingsRpcHandlers } from '@/server/settings/settings-rpc-handlers.server'

// The settings RPC in-process (`RpcTest`) over a settings file in a private temp directory.

const root = mkdtempSync(path.join(tmpdir(), 'vltra-settings-rpc-'))

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('SettingsRpcs', () => {
  it.effect('saves the whole set and answers what is kept', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettings(path.join(root, 'settings.json'))

      const client = yield* RpcTest.makeClient(SettingsRpcs).pipe(
        Effect.provide(SettingsRpcHandlers.pipe(Layer.provide(Layer.succeed(Settings, settings))))
      )

      const saved = { keymap: { down: 'n' }, wakeTime: '07:30' }

      expect(yield* client.SaveSettings(saved)).toEqual(saved)
      expect(yield* settings.current).toEqual(saved)
    }).pipe(Effect.scoped)
  )
})
