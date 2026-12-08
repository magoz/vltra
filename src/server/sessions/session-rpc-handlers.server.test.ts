import { describe, expect, it } from '@effect/vitest'
import { Effect, Exit, Layer } from 'effect'
import { RpcTest } from 'effect/rpc'
import { SessionRefused, SessionRpcs } from '@/domain/SessionRpcs'
import { fromSnapshot } from '@/domain/VltraModel'
import type { OpenCodeSnapshot } from '@/domain/VltraModel'
import { VltraStore, makeVltraStore } from '@/lib/data/vltra/store'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import { makeFakeDirectories } from '@/lib/services/directories/testing/fake-directories'
import { emptySnapshot, makeFakeOpenCode } from '@/lib/services/opencode/testing/fake-opencode'
import { SessionRpcHandlers } from '@/server/sessions/session-rpc-handlers.server'

// The session RPCs in-process (`RpcTest`): the real handlers over the fake OpenCode, folders and
// a store holding the watcher's view (never a live service).

const idle = baseTime + 10

const snapshot: OpenCodeSnapshot = {
  ...emptySnapshot,
  sessions: [
    sessionRecord('ses_finished', { idle, outcome: 'succeeded' }),
    sessionRecord('ses_handled', { idle, handled: idle, outcome: 'succeeded' }),
    sessionRecord('ses_working', { idle, outcome: 'succeeded' })
  ],
  running: ['ses_working']
}

const setUp = Effect.gen(function* () {
  const fake = yield* makeFakeOpenCode(snapshot)
  const directories = yield* makeFakeDirectories([])

  const store = Layer.effect(
    VltraStore,
    Effect.gen(function* () {
      const created = yield* makeVltraStore(webUrl)

      yield* created.commit(view => ({ ...view, model: fromSnapshot(snapshot, baseTime) }))

      return created
    })
  )

  const layer = SessionRpcHandlers.pipe(
    Layer.provide(Layer.mergeAll(store, fake.layer, directories.layer))
  )

  const client = yield* RpcTest.makeClient(SessionRpcs).pipe(Effect.provide(layer))

  return { fake, client }
})

describe('SessionRpcs', () => {
  it.effect('marks done, reopens, snoozes and wakes through the server actions’ Effects', () =>
    Effect.gen(function* () {
      const { fake, client } = yield* setUp

      expect(yield* client.MarkHandled({ sessionID: 'ses_finished' })).toBe('handled')
      expect(yield* client.MarkHandled({ sessionID: 'ses_handled' })).toBe('already-handled')
      expect(yield* client.Reopen({ sessionID: 'ses_handled' })).toBe('reopened')
      // The test clock starts at 0: an hour ahead of it.
      yield* client.Snooze({ sessionID: 'ses_finished', until: 60 * 60_000 })
      yield* client.Unsnooze({ sessionID: 'ses_finished' })

      expect((yield* fake.calls).map(call => call.op)).toEqual([
        'setHandled',
        'setHandled',
        'setSnoozed',
        'setSnoozed'
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('refuses with the user-safe words', () =>
    Effect.gen(function* () {
      const { fake, client } = yield* setUp

      expect(yield* Effect.flip(client.MarkHandled({ sessionID: 'ses_missing' }))).toEqual(
        new SessionRefused({ message: 'Session not found' })
      )
      expect(yield* Effect.flip(client.MarkHandled({ sessionID: 'ses_working' }))).toEqual(
        new SessionRefused({ message: 'Only a finished session can be marked done or snoozed' })
      )
      expect(
        yield* Effect.flip(client.Snooze({ sessionID: 'ses_finished', until: baseTime }))
      ).toEqual(new SessionRefused({ message: 'Pick a time ahead, within a year' }))
      expect(yield* fake.calls).toEqual([])
    }).pipe(Effect.scoped)
  )

  it.effect('answers a defect as a bare Internal error', () =>
    Effect.gen(function* () {
      const directories = yield* makeFakeDirectories([])

      // No store: the handler dies reading it.
      const store = Layer.succeed(
        VltraStore,
        VltraStore.of({
          ...(yield* makeVltraStore(webUrl)),
          view: Effect.die(new Error('secret server detail'))
        })
      )

      const fake = yield* makeFakeOpenCode(snapshot)

      const client = yield* RpcTest.makeClient(SessionRpcs).pipe(
        Effect.provide(
          SessionRpcHandlers.pipe(
            Layer.provide(Layer.mergeAll(store, fake.layer, directories.layer))
          )
        )
      )

      const exit = yield* Effect.exit(client.MarkHandled({ sessionID: 'ses_finished' }))

      expect(exit).toEqual(Exit.die('Internal error'))
    }).pipe(Effect.scoped)
  )
})
