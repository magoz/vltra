import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { TestClock } from 'effect/testing'
import {
  preloadReload,
  preloadReloadKey,
  preloadReloadWindowMillis,
  reloadAfterPreloadError
} from './PreloadReload.ts'

const marker = (build: string, at: number) => ({ build, at })

const stored = (build: string, at: number) => JSON.stringify(marker(build, at))

describe('preloadReload', () => {
  it('reloads a tab that never reloaded for a failure', () => {
    assert.deepStrictEqual(
      preloadReload({ build: '/assets/main-a.js', stored: undefined, now: 1_000 }),
      marker('/assets/main-a.js', 1_000)
    )
  })

  it('reloads a build once: the same build failing again moments later shows the failure', () => {
    assert.isNull(
      preloadReload({
        build: '/assets/main-a.js',
        stored: stored('/assets/main-a.js', 1_000),
        now: 1_000 + preloadReloadWindowMillis - 1
      })
    )
  })

  it('reloads again for a newer build (a later deploy) or long after', () => {
    assert.deepStrictEqual(
      preloadReload({
        build: '/assets/main-b.js',
        stored: stored('/assets/main-a.js', 1_000),
        now: 2_000
      }),
      marker('/assets/main-b.js', 2_000)
    )
    assert.deepStrictEqual(
      preloadReload({
        build: '/assets/main-a.js',
        stored: stored('/assets/main-a.js', 1_000),
        now: 1_000 + preloadReloadWindowMillis
      }),
      marker('/assets/main-a.js', 1_000 + preloadReloadWindowMillis)
    )
  })

  it('counts an unreadable marker as none', () => {
    assert.deepStrictEqual(
      preloadReload({ build: 'b', stored: 'not json', now: 5 }),
      marker('b', 5)
    )
    assert.deepStrictEqual(
      preloadReload({ build: 'b', stored: '{"build":1}', now: 5 }),
      marker('b', 5)
    )
  })
})

describe('reloadAfterPreloadError', () => {
  it.effect('reloads once per build, the marker stored first', () =>
    Effect.gen(function* () {
      let reloads = 0
      const store = yield* KeyValueStore.KeyValueStore

      const reload = Effect.gen(function* () {
        // The marker is stored before the page goes.
        assert.strictEqual(yield* store.get(preloadReloadKey), stored('a', 1_000))
        reloads += 1
      }).pipe(Effect.orDie)

      yield* TestClock.adjust('1 second')
      assert.isTrue(
        yield* reloadAfterPreloadError({ build: 'a', answers: Effect.succeed(true), reload })
      )
      // The reload loaded the same build, whose chunk fails again: no second reload.
      yield* TestClock.adjust('2 seconds')
      assert.isFalse(
        yield* reloadAfterPreloadError({ build: 'a', answers: Effect.succeed(true), reload })
      )
      assert.strictEqual(reloads, 1)
    }).pipe(Effect.provide(KeyValueStore.layerMemory))
  )

  it.effect(
    'never reloads offline: the failure shows and a later failure online still reloads',
    () =>
      Effect.gen(function* () {
        let reloads = 0
        const store = yield* KeyValueStore.KeyValueStore

        const reload = Effect.sync(() => {
          reloads += 1
        })

        // Offline the page's URL doesn't answer: a reload would show the browser's error page.
        assert.isFalse(
          yield* reloadAfterPreloadError({ build: 'a', answers: Effect.succeed(false), reload })
        )
        assert.strictEqual(reloads, 0)
        assert.isUndefined(yield* store.get(preloadReloadKey))

        // Back online, a chunk a deploy replaced still reloads once.
        assert.isTrue(
          yield* reloadAfterPreloadError({ build: 'a', answers: Effect.succeed(true), reload })
        )
        assert.strictEqual(reloads, 1)
      }).pipe(Effect.provide(KeyValueStore.layerMemory))
  )
})
