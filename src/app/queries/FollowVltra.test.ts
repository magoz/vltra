import type { LiveVltra } from '#domain/Board'
import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer, Queue, Ref, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { TestClock } from 'effect/testing'
import { Query } from 'effect/ui'
import { changeOf, row, snapshotOf } from '../testing/Fixtures.ts'
import { drop, makeMemoryVltra } from '../vltra/testing/MemoryVltra.ts'
import { FollowVltra } from './FollowVltra.ts'

type Seen = AsyncResult.AsyncResult<LiveVltra, never>

/** What the page would show: each result's titles, and whether it is reconnecting. */
const shown = (result: Seen | undefined) =>
  result !== undefined && AsyncResult.isSuccess(result)
    ? {
        titles: Array.from(result.value.rows.values(), item => item.title),
        waiting: result.waiting
      }
    : undefined

/** Lets every fiber run what it can at the current (test) time. */
const settle = Effect.gen(function* () {
  for (let step = 0; step < 20; step += 1) yield* Effect.yieldNow
})

const follow = (visibility: Query.SettableSignal) =>
  Effect.gen(function* () {
    const memory = yield* makeMemoryVltra(snapshotOf([row('ses_a', { title: 'first' })]))

    const layer = FollowVltra.layer.pipe(
      Layer.provide(memory.layer),
      Layer.provideMerge(Query.layer()),
      Layer.provide(Layer.succeed(Query.Visibility, visibility))
    )

    const latest = yield* Ref.make<Seen | undefined>(undefined)

    yield* FollowVltra.changes({}).pipe(
      Stream.runForEach(result => Ref.set(latest, result)),
      Effect.provide(layer),
      Effect.forkScoped
    )

    yield* settle

    return {
      memory,
      seen: Effect.map(Ref.get(latest), shown),
      connection: Queue.take(memory.connections)
    }
  })

describe('FollowVltra', () => {
  it.effect('loads the snapshot after the first event, then applies changes in place', () =>
    Effect.gen(function* () {
      const { memory, seen, connection } = yield* follow(Query.makeSignal(true))
      const first = yield* connection

      // Nothing to show before the snapshot.
      expect(yield* seen).toBeUndefined()

      yield* Queue.offer(first, changeOf({ initial: true }))
      yield* settle

      expect(yield* seen).toEqual({ titles: ['first'], waiting: false })

      yield* Queue.offer(first, changeOf({ rows: [row('ses_a', { title: 'renamed' })] }))
      yield* settle

      expect(yield* seen).toEqual({ titles: ['renamed'], waiting: false })
      expect(yield* Ref.get(memory.reads)).toBe(1)
    }).pipe(Effect.scoped)
  )

  it.effect('reloads when a change names a project it has not seen', () =>
    Effect.gen(function* () {
      const { memory, seen, connection } = yield* follow(Query.makeSignal(true))
      const first = yield* connection

      yield* Queue.offer(first, changeOf({ initial: true }))
      yield* settle
      yield* Ref.set(
        memory.snapshot,
        snapshotOf([row('ses_a', { title: 'first' }), row('ses_b', { projectID: 'prj_new' })])
      )
      yield* Queue.offer(first, changeOf({ rows: [row('ses_b', { projectID: 'prj_new' })] }))
      yield* settle

      expect(yield* seen).toEqual({ titles: ['first', 'ses_b'], waiting: false })
      expect(yield* Ref.get(memory.reads)).toBe(2)
    }).pipe(Effect.scoped)
  )

  it.effect('keeps the last vltra while reconnecting, backing off 1s, 2s, 4s…', () =>
    Effect.gen(function* () {
      const { memory, seen, connection } = yield* follow(Query.makeSignal(true))
      const first = yield* connection

      yield* Queue.offer(first, changeOf({ initial: true }))
      yield* settle

      // The server stops: the stream drops and every attempt fails until it is back.
      yield* Ref.set(memory.down, true)
      yield* drop(first)
      yield* settle

      expect(yield* seen).toEqual({ titles: ['first'], waiting: true })

      // Attempts at 1s, then 2s after that (both fail).
      yield* TestClock.adjust('1 second')
      yield* settle
      yield* TestClock.adjust('2 seconds')
      yield* settle

      // Back, but the next attempt is 4s after the second failure.
      yield* Ref.set(memory.down, false)
      yield* TestClock.adjust('3999 millis')
      yield* settle

      expect(yield* Queue.size(memory.connections)).toBe(0)

      yield* TestClock.adjust('2 millis')
      yield* settle

      const second = yield* connection

      expect(yield* seen).toEqual({ titles: ['first'], waiting: true })

      yield* Ref.set(memory.snapshot, snapshotOf([row('ses_a', { title: 'after' })]))
      yield* Queue.offer(second, changeOf({ initial: true }))
      yield* settle

      expect(yield* seen).toEqual({ titles: ['after'], waiting: false })
    }).pipe(Effect.scoped)
  )

  it.effect('reconnects at once when the page shows again', () =>
    Effect.gen(function* () {
      const visibility = Query.makeSignal(true)
      const { memory, seen, connection } = yield* follow(visibility)
      const first = yield* connection

      yield* Queue.offer(first, changeOf({ initial: true }))
      yield* settle
      yield* drop(first)
      yield* settle

      visibility.set(false)
      yield* settle

      expect(yield* Queue.size(memory.connections)).toBe(0)

      visibility.set(true)
      yield* settle

      const second = yield* connection

      yield* Queue.offer(second, changeOf({ initial: true }))
      yield* settle

      expect(yield* seen).toEqual({ titles: ['first'], waiting: false })
    }).pipe(Effect.scoped)
  )
})
