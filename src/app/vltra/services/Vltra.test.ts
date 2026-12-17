import { busyMerges } from '#domain/testing/MergesFixtures'
import { MergesStatus } from '#domain/Merges'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'
import { Vltra } from './Vltra.ts'

/** A browser whose GETs answer as told, even after a successful pairing POST. */
const answering = (status: number, body: string | null = null) =>
  Vltra.layerBrowser.pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.mapRequest(
          HttpClient.make(request =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                request.method === 'POST'
                  ? new Response(null, { status: 204 })
                  : new Response(body, { status, headers: { 'content-type': 'application/json' } })
              )
            )
          ),
          HttpClientRequest.prependUrl('http://vltra.test')
        )
      )
    )
  )

describe('Vltra.layerBrowser, chat pairing', () => {
  it.effect('offers pairing only on a 401 and requires the browser to send the cookie back', () =>
    Effect.gen(function* () {
      const browser = Effect.gen(function* () {
        const vltra = yield* Vltra

        return { status: yield* vltra.chatStatus, verified: yield* vltra.pairChat }
      })

      const check = (status: number) => browser.pipe(Effect.provide(answering(status)))

      assert.deepStrictEqual(yield* check(401), { status: 'signedOut', verified: false })
      assert.deepStrictEqual(yield* check(204), { status: 'paired', verified: true })
      assert.deepStrictEqual(yield* check(502), { status: 'unavailable', verified: false })
      assert.deepStrictEqual(yield* check(404), { status: 'unavailable', verified: false })
    })
  )
})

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
