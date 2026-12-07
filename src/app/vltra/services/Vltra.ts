import { VltraChange, VltraSnapshot } from '#domain/Vltra'
import { Cause, Context, Data, Effect, Layer, Option, Queue, Schema, Stream } from 'effect'
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'

/** The link to Vltra dropped, or a read failed: the live query reconnects. */
export class VltraDisconnected extends Data.TaggedError('VltraDisconnected')<{
  readonly reason: string
}> {}

const decodeChange = Schema.decodeUnknownOption(Schema.fromJsonString(VltraChange))

/**
 * The page's link to Vltra's server (DESIGN.md "Vltra API"): the snapshot (`GET /api/vltra`) and
 * the event stream (`GET /api/vltra/events`). Queries capture it; components never name it.
 */
export class Vltra extends Context.Service<
  Vltra,
  {
    /** The whole vltra now. */
    readonly snapshot: Effect.Effect<VltraSnapshot, VltraDisconnected>
    /**
     * The `vltra.changed` events of one connection, opened when run: an `initial` one first,
     * then each change. Fails when the connection drops; undecodable events are skipped.
     */
    readonly changes: Stream.Stream<VltraChange, VltraDisconnected>
  }
>()('vltra/Vltra') {
  /** Over the page's `HttpClient` and the browser's `EventSource`, on the page's origin. */
  static readonly layerBrowser = Layer.effect(
    Vltra,
    Effect.gen(function* () {
      const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)

      const snapshot = HttpClientRequest.get('/api/vltra').pipe(
        HttpClientRequest.setHeader('cache-control', 'no-store'),
        client.execute,
        Effect.flatMap(HttpClientResponse.schemaBodyJson(VltraSnapshot)),
        Effect.mapError(error => new VltraDisconnected({ reason: error.message }))
      )

      const changes = Stream.callback<VltraChange, VltraDisconnected>(queue =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const source = new EventSource('/api/vltra/events')

            source.addEventListener('vltra.changed', event => {
              Option.map(decodeChange(event.data), change => Queue.offerUnsafe(queue, change))
            })

            source.addEventListener('error', () =>
              Queue.failCauseUnsafe(
                queue,
                Cause.fail(new VltraDisconnected({ reason: 'the event stream dropped' }))
              )
            )

            return source
          }),
          source => Effect.sync(() => source.close())
        )
      )

      return Vltra.of({ snapshot, changes })
    })
  )
}
