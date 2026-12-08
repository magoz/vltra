import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { RpcTest } from 'effect/rpc'
import { LaunchRefused, LaunchRpcs } from '@/domain/LaunchRpcs'
import { fromSnapshot } from '@/domain/VltraModel'
import { InProcessBackendLive, Launches, makeLaunches } from '@/lib/data/vltra/launches'
import { VltraStore, makeVltraStore } from '@/lib/data/vltra/store'
import { baseTime, webUrl } from '@/lib/data/vltra/testing/fixtures'
import { makeFakeDirectories } from '@/lib/services/directories/testing/fake-directories'
import { emptySnapshot, makeFakeOpenCode } from '@/lib/services/opencode/testing/fake-opencode'
import { makeFakeRepos } from '@/lib/services/repos/testing/fake-repos'
import { LaunchRpcHandlers } from '@/server/launches/launch-rpc-handlers.server'

// The launch RPCs in-process (`RpcTest`): the real handler over the real registry, the fake
// OpenCode and repositories (never a live service).

describe('LaunchRpcs', () => {
  it.effect('refuses with the user-safe words; suggests the fallback branch without a model', () =>
    Effect.gen(function* () {
      const fake = yield* makeFakeOpenCode(emptySnapshot)
      const repos = yield* makeFakeRepos([])
      const directories = yield* makeFakeDirectories([])

      const store = Layer.effect(
        VltraStore,
        Effect.gen(function* () {
          const created = yield* makeVltraStore(webUrl)

          yield* created.commit(view => ({ ...view, model: fromSnapshot(emptySnapshot, baseTime) }))

          return created
        })
      )

      const launches = Layer.effect(Launches, makeLaunches({ readyFor: '10 minutes' })).pipe(
        Layer.provide(InProcessBackendLive),
        Layer.provide(Layer.mergeAll(store, fake.layer, repos.layer, directories.layer))
      )

      const client = yield* RpcTest.makeClient(LaunchRpcs).pipe(
        Effect.provide(
          LaunchRpcHandlers.pipe(
            Layer.provide(Layer.mergeAll(launches, fake.layer, repos.layer))
          )
        )
      )

      expect(yield* Effect.flip(client.DismissLaunch({ id: 'launch_none' }))).toEqual(
        new LaunchRefused({ message: 'That launch is gone' })
      )

      // Without a model the branch is the task's slug.
      expect(yield* client.SuggestBranch({ task: 'Fix the flaky reload test' })).toEqual({
        branch: 'feat/fix-the-flaky-reload-test',
        source: 'fallback'
      })

      // A folder that is no checkout: refused with the server's words.
      expect(yield* Effect.flip(client.NewSession({ directory: '/tmp/nowhere' }))).toBeInstanceOf(
        LaunchRefused
      )
    }).pipe(Effect.scoped)
  )
})
