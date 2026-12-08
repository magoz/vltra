import { busyMerges } from '#domain/testing/MergesFixtures'
import { MergesStatus } from '#domain/Merges'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'
import { Vltra } from './Vltra.ts'

// The browser's `Vltra` over an HTTP client that answers `GET /api/vltra/merges` as told: the
// route's own 503 (`merge-queue` down) is told apart from any other failure (Vltra's server).

/** `Vltra.layerBrowser` over a client answering every request with `status` and `body`. */
const answering = (status: number, body: string) =>
  Vltra.layerBrowser.pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.mapRequest(
          HttpClient.make(request =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(body, { status, headers: { 'content-type': 'application/json' } })
              )
            )
          ),
          HttpClientRequest.prependUrl('http://vltra.test')
        )
      )
    )
  )

const readMerges = (status: number, body: string) =>
  Effect.flatMap(Vltra, vltra => vltra.merges).pipe(Effect.provide(answering(status, body)))

const encodeMerges = Schema.encodeEffect(Schema.fromJsonString(MergesStatus))

describe('Vltra.layerBrowser, the merges read', () => {
  it.effect('reads the merges on a 200', () =>
    Effect.gen(function* () {
      const merges = yield* readMerges(200, yield* encodeMerges(busyMerges))

      assert.deepStrictEqual(merges, busyMerges)
    })
  )

  it.effect("fails as merge-queue unreachable on the route's own 503", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        readMerges(
          503,
          JSON.stringify({ unavailable: 'merge-queue', error: 'merge-queue timed out' })
        )
      )

      assert.strictEqual(error._tag, 'MergeQueueUnreachable')
      assert.strictEqual(error.reason, 'merge-queue timed out')
    })
  )

  it.effect("fails as Vltra disconnected on any other 503 (a proxy's, a server's own)", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(readMerges(503, '<html>Service Unavailable</html>'))

      assert.strictEqual(error._tag, 'VltraDisconnected')
    })
  )

  it.effect("fails as Vltra disconnected on a JSON 503 that is not the route's", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(readMerges(503, JSON.stringify({ error: 'unavailable' })))

      assert.strictEqual(error._tag, 'VltraDisconnected')
    })
  )

  it.effect('fails as Vltra disconnected on another error status', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(readMerges(500, JSON.stringify({ error: 'internal' })))

      assert.strictEqual(error._tag, 'VltraDisconnected')
    })
  )
})
