// @vitest-environment node
import { createServer } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from '@effect/vitest'
import { Effect, Schema } from 'effect'
import { makeMergeQueue } from '@/lib/services/merge-queue/live-layer'
import { MergeQueueUnavailableError } from '@/lib/services/merge-queue/service'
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

describe('MergeQueueLive', () => {
  it.effect("reads merge-queue's status as it answered on the box, its other fields ignored", () =>
    Effect.gen(function* () {
      answer(200, JSON.stringify(live))

      const status = yield* makeMergeQueue(base).status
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
      expect(status.queue).toEqual({ asOf: 1796765549000, items: [] })
      expect(status.box?.box.slots).toEqual({ used: 1, cap: 16 })
      // The box's old run lists, the pressures, GitHub's budget, the minter's heartbeat: not read.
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

      const { queue } = yield* makeMergeQueue(base).status

      expect(queue?.items.map(item => [item.kind, item.position, item.state])).toEqual([
        ['run', 1, 'admitted'],
        ['run', 2, 'admitted'],
        ['run', 3, 'admitted'],
        ['run', 4, 'waiting'],
        ['run', 5, 'waiting'],
        ['run', 6, 'unseen'],
        ['merge', 7, 'waiting']
      ])
      expect(queue?.items[6]).toMatchObject({
        entry: 'o-o-850-mxf6abcd',
        detail: "waits for #813's gate in magoz/o-o"
      })
    })
  )

  it.effect('reads a status without a box (no minter) and tm.sh entries', () =>
    Effect.gen(function* () {
      answer(
        200,
        JSON.stringify({
          version: '0.0.0',
          updatedAt: 1,
          github: { used: 0, budget: 1500 },
          queues: [
            {
              repo: 'magoz/o-o',
              entries: [
                {
                  pr: 7,
                  stage: 'gate',
                  outcome: 'active',
                  startedAt: 1,
                  stageAt: 1,
                  updatedAt: 1,
                  dry: false,
                  source: 'tm.sh',
                  repo: 'magoz/o-o',
                  head: 'abc'
                }
              ]
            }
          ]
        })
      )

      const status = yield* makeMergeQueue(base).status

      expect(status.box).toBeUndefined()
      expect(status.queues[0]?.entries[0]?.source).toBe('tm.sh')
    })
  )

  it.effect(
    'fails with MergeQueueUnavailableError on an error status, a bad answer, or no server',
    () =>
      Effect.gen(function* () {
        answer(503, JSON.stringify({ error: 'down' }))

        expect(yield* Effect.flip(makeMergeQueue(base).status)).toEqual(
          new MergeQueueUnavailableError({ message: 'merge-queue answered 503' })
        )

        answer(200, JSON.stringify({ queues: 'nope' }))

        expect(yield* Effect.flip(makeMergeQueue(base).status)).toEqual(
          new MergeQueueUnavailableError({ message: 'merge-queue answer unreadable' })
        )

        // Port 1 on loopback: nothing listens there.
        expect(yield* Effect.flip(makeMergeQueue('http://127.0.0.1:1').status)).toEqual(
          new MergeQueueUnavailableError({ message: 'merge-queue unreachable' })
        )
      })
  )
})
