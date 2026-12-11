// @vitest-environment node
import { createServer } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from '@effect/vitest'
import { Effect, Logger, Schema } from 'effect'
import { makeMergeQueue } from '@/lib/services/merge-queue/live-layer'
import { MergeQueueUnavailableError } from '@/lib/services/merge-queue/service'
import { GateOutcome } from '@/lib/services/merge-queue/wire'
import contract from '@/lib/services/merge-queue/testing/queue.contract.json'
import live from '@/lib/services/merge-queue/testing/status-live.json'

// A throwaway loopback server answering like `merge-queue`.
let current: readonly [number, string] = [404, '']

const server = createServer((request, response) => {
  if (request.url !== '/api/status') {
    response.writeHead(404).end()

    return
  }

  response.writeHead(current[0], { 'content-type': 'application/json' }).end(current[1])
})

const decodeAddress = Schema.decodeUnknownPromise(Schema.Struct({ port: Schema.Number }))

let base = ''

beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))

  base = `http://127.0.0.1:${(await decodeAddress(server.address())).port}`
})

afterAll(() => new Promise<void>(resolve => server.close(() => resolve())))

/** The next answer: a status and a JSON body. */
const answer = (status: number, body: string) => {
  current = [status, body]
}

const [liveEntries] = live.queues

/** The live capture with o-o's entries replaced. */
const withEntries = (entries: ReadonlyArray<unknown>) => ({
  ...live,
  queues: [{ repo: 'magoz/o-o', entries }]
})

describe('MergeQueueLive', () => {
  it.effect("reads merge-queue's status as it answered on the box, its other fields ignored", () =>
    Effect.gen(function* () {
      answer(200, JSON.stringify(live))

      const status = yield* (yield* makeMergeQueue(base)).status
      const [o] = status.queues

      expect(o?.repo).toBe('magoz/o-o')
      expect(o?.entries.map(entry => [entry.pr, entry.source, entry.stage, entry.outcome])).toEqual(
        [
          [813, 'merge-queue', 'gate', 'failed'],
          [850, 'merge-queue', 'smoke', 'passed'],
          [848, 'merge-queue', 'smoke', 'passed'],
          [847, 'merge-queue', 'smoke', 'passed'],
          [849, 'merge-queue', 'smoke', 'passed']
        ]
      )
      expect(o?.entries[1]).toMatchObject({
        result: { gateRun: 48158952125 },
        deploy: { outcome: { conclusion: 'success', smoke: 'success' } }
      })
      expect(status.queue).toEqual({ asOf: 1796765549000, minter: 'polling', items: [] })
      expect(status.box?.box.slots).toEqual({ used: 1, cap: 16 })
      expect(status.box?.latestFailure?.id).toBe(48164499713)
      expect(status.unreadable).toBe(0)
      // The box's old run lists, the pressures, GitHub's budget: not read.
      expect(Object.keys(status.box ?? {})).not.toContain('running')
      expect(Object.keys(status)).not.toContain('github')
    })
  )

  it.effect("decodes merge-queue's queue contract: runs and a merge, any priority class", () =>
    Effect.gen(function* () {
      answer(
        200,
        JSON.stringify({ ...live, queue: { ...contract, order: ['urgent', 'new-class'] } })
      )

      const { queue, unreadable } = yield* (yield* makeMergeQueue(base)).status

      expect(queue?.items.map(item => [item.kind, item.position, item.state])).toEqual([
        ['run', 1, 'admitted'],
        ['run', 2, 'admitted'],
        ['run', 3, 'admitted'],
        ['run', 4, 'admitted'],
        ['run', 5, 'admitted'],
        ['run', 6, 'waiting'],
        ['run', 7, 'waiting'],
        ['run', 8, 'waiting'],
        ['run', 9, 'waiting'],
        ['run', 10, 'stalled'],
        ['run', 11, 'unseen'],
        ['run', 12, 'stalled'],
        ['merge', 13, 'waiting'],
        ['merge', 14, 'waiting']
      ])
      // merge-queue#29's: the box's scale-set listener; #32's: a repository it left out, and why.
      expect(queue?.listener).toEqual({
        state: 'running',
        at: 1796764660000,
        skipped: [{ repo: 'magoz/eat', why: 'scale set eat-gate: not found (404 Not Found)' }]
      })
      // merge-queue#20's fields: a run's workflow, its file's stages, its entry's history.
      expect(queue?.items[0]).toMatchObject({
        workflow: 'verify',
        stages: [
          { job: 'static', name: 'static' },
          { job: 'unit', name: 'unit (…)', needs: ['static'] },
          { job: 'test', name: 'test', needs: ['static', 'unit'] }
        ],
        history: [{ what: 'queued (normal) again after failed at gate: run gone (404)' }, {}, {}]
      })
      expect(queue?.items[13]).toMatchObject({ pr: 857, history: [{ what: 'queued (urgent)' }] })
      // merge-queue#21's: a run's GitHub status (its conclusion once completed), a merge's stages.
      expect(queue?.items[0]).toMatchObject({ status: 'in_progress' })
      expect(queue?.items[0]?.kind === 'run' && queue.items[0].conclusion).toBeUndefined()
      expect(queue?.items[12]).toMatchObject({
        kind: 'merge',
        stages: [
          { job: 'static', name: 'static' },
          { job: 'test', name: 'test', needs: ['static'] }
        ]
      })
      expect(queue?.items[12]).toMatchObject({
        entry: 'o-o-850-mxf6abcd',
        detail: "waits for #813's gate in magoz/o-o"
      })
      expect(unreadable).toBe(0)
    })
  )

  it.effect('takes values it does not know where it only words or compares them', () =>
    Effect.gen(function* () {
      const [, merge] = contract.items

      answer(
        200,
        JSON.stringify({
          ...withEntries([
            {
              ...liveEntries?.entries[0],
              state: 'paused',
              gateStage: 'verifying',
              result: GateOutcome.cases.Refused.make({ reason: 'NEW_REASON', detail: 'why' })
            }
          ]),
          queue: {
            ...contract,
            items: [
              {
                ...contract.items[0],
                state: 'parked',
                lane: 'gpu',
                event: 'merge_group',
                jobs: [{ name: 'unit', state: 'timed_out' }]
              },
              { ...merge, state: 'held' }
            ]
          }
        })
      )

      const status = yield* (yield* makeMergeQueue(base)).status

      expect(status.unreadable).toBe(0)
      expect(status.queues[0]?.entries[0]).toMatchObject({
        state: 'paused',
        gateStage: 'verifying',
        result: { reason: 'NEW_REASON' }
      })
      expect(status.queue?.items.map(item => item.state)).toEqual(['parked', 'held'])
    })
  )

  it.effect(
    'reads a malformed workflow, stages, history or listener as absent, its item kept',
    () =>
      Effect.gen(function* () {
        const [gateRun, ...items] = contract.items

        answer(
          200,
          JSON.stringify({
            ...withEntries([{ ...liveEntries?.entries[0], history: 'queued' }]),
            queue: {
              ...contract,
              listener: { state: 'stopped' },
              items: [
                {
                  ...gateRun,
                  workflow: 7,
                  stages: [{ name: 'static' }],
                  history: [{ at: 'now' }],
                  status: false,
                  conclusion: 1
                },
                ...items
              ]
            }
          })
        )

        const status = yield* (yield* makeMergeQueue(base)).status
        const [run] = status.queue?.items ?? []

        expect(status.queue?.listener).toBeUndefined()
        expect(status.unreadable).toBe(0)
        const entry = status.queues[0]?.entries[0]

        expect(entry).toMatchObject({ pr: 813, source: 'merge-queue' })
        expect(entry?.source === 'merge-queue' ? entry.history : 'not read').toBeUndefined()
        expect(run).toMatchObject({ kind: 'run', id: 48161925457 })
        expect(
          run?.kind === 'run' && [run.workflow, run.stages, run.history, run.status, run.conclusion]
        ).toEqual([undefined, undefined, undefined, undefined, undefined])
      })
  )

  it.effect("reads an entry's required checks (merge-queue#38); a malformed list as absent", () =>
    Effect.gen(function* () {
      const [first, second] = liveEntries?.entries ?? []
      const checks = [{ name: 'districts-release', state: 'pending', detail: 'in_progress' }]

      answer(
        200,
        JSON.stringify(
          withEntries([
            { ...first, gateStage: 'required', requiredChecks: checks },
            { ...second, requiredChecks: [{ name: 'districts-release' }] }
          ])
        )
      )

      const status = yield* (yield* makeMergeQueue(base)).status
      const [waiting, odd] = status.queues[0]?.entries ?? []

      expect(status.unreadable).toBe(0)
      // Its `detail` is not read.
      expect(waiting).toMatchObject({
        gateStage: 'required',
        requiredChecks: [{ name: 'districts-release', state: 'pending' }]
      })
      expect(odd?.source === 'merge-queue' ? odd.requiredChecks : 'not read').toBeUndefined()
    })
  )

  it.effect("reads a malformed listener's skipped as absent, the listener kept", () =>
    Effect.gen(function* () {
      answer(
        200,
        JSON.stringify({
          ...live,
          queue: {
            ...contract,
            listener: { state: 'running', at: 1796764660000, skipped: [{ repo: 'magoz/eat' }] }
          }
        })
      )

      const status = yield* (yield* makeMergeQueue(base)).status

      expect(status.queue?.listener).toEqual({ state: 'running', at: 1796764660000 })
      expect(status.unreadable).toBe(0)
    })
  )

  it.effect("reads the listener's budgets and a minter with no slots (merge-queue#36)", () =>
    Effect.gen(function* () {
      const budgets = {
        heavy: { used: 5, cap: 11 },
        reserve: 6,
        light: { used: 2, cap: 3 },
        tail: { used: 0, cap: 2 }
      }

      // The minter with no slots: every slot is the listener's.
      const queue = { ...contract, minter: 'no-slots' }
      const slots = { used: 7, cap: 16 }

      answer(
        200,
        JSON.stringify({
          ...live,
          box: {
            box: {
              slots,
              full: { used: 0, cap: 1 },
              light: { used: 0, cap: 1 },
              minterSlots: 0,
              listener: budgets
            }
          },
          queue
        })
      )

      const merges = yield* makeMergeQueue(base)
      const read = yield* merges.status

      expect(read.box?.box.listener).toEqual(budgets)
      expect(read.queue?.minter).toBe('no-slots')
      expect(read.unreadable).toBe(0)

      // A malformed listener is absent, the box kept; the minter's full and light may go.
      answer(
        200,
        JSON.stringify({
          ...live,
          box: { box: { slots, listener: { ...budgets, reserve: 'six' } } },
          queue
        })
      )

      const odd = yield* merges.status

      expect(odd.box?.box).toEqual({ slots })
    })
  )

  it.effect('leaves out and counts what it cannot read: one odd item never blanks the rest', () =>
    Effect.gen(function* () {
      answer(
        200,
        JSON.stringify({
          ...withEntries([{ pr: 'eight' }, ...(liveEntries?.entries ?? []).slice(0, 2)]),
          box: { ...live.box, latestFailure: { repo: 'magoz/o-o' } },
          queue: { ...contract, items: [{ kind: 'lease' }, ...contract.items] }
        })
      )

      const status = yield* (yield* makeMergeQueue(base)).status

      expect(status.queues[0]?.entries.map(entry => entry.pr)).toEqual([813, 850])
      expect(status.queue?.items).toHaveLength(14)
      expect(status.box?.latestFailure).toBeUndefined()
      expect(status.unreadable).toBe(3)
    })
  )

  it.effect(
    'fails with MergeQueueUnavailableError on an error status, a bad answer, or no server',
    () =>
      Effect.gen(function* () {
        const mergeQueue = yield* makeMergeQueue(base)

        answer(503, JSON.stringify({ error: 'down' }))

        expect(yield* Effect.flip(mergeQueue.status)).toEqual(
          new MergeQueueUnavailableError({ message: 'merge-queue answered 503' })
        )

        answer(200, JSON.stringify({ queues: 'nope' }))

        expect(yield* Effect.flip(mergeQueue.status)).toEqual(
          new MergeQueueUnavailableError({ message: 'merge-queue answer unreadable' })
        )

        // Port 1 on loopback: nothing listens there.
        expect(yield* Effect.flip((yield* makeMergeQueue('http://127.0.0.1:1')).status)).toEqual(
          new MergeQueueUnavailableError({ message: 'merge-queue unreachable' })
        )
      })
  )

  it.effect(
    'logs going down and coming back, and items unread or readable again, once each',
    () => {
      const lines: Array<string> = []

      const logger = Logger.make(({ message }) => {
        lines.push(Array.isArray(message) ? message.join(' ') : String(message))
      })

      return Effect.gen(function* () {
        const mergeQueue = yield* makeMergeQueue(base)
        const read = Effect.ignore(mergeQueue.status)

        answer(503, JSON.stringify({ error: 'down' }))
        yield* read
        yield* read
        yield* read
        answer(200, JSON.stringify(live))
        yield* read
        yield* read
        answer(200, JSON.stringify(withEntries([{ pr: 'eight' }])))
        yield* read
        yield* read
        answer(200, JSON.stringify(live))
        yield* read

        expect(lines).toEqual([
          'merge-queue unreachable merge-queue answered 503',
          'merge-queue reachable again',
          'merge-queue items left out unread 1',
          'merge-queue items all readable again'
        ])
      }).pipe(Effect.provide(Logger.layer([logger])))
    }
  )
})
