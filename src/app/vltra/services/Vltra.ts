import { MergeQueueUnreachable, MergesStatus, MergesUnavailable } from '#domain/Merges'
import {
  HostSummary,
  HostUsage,
  LauncherList,
  PushSettings,
  SessionSummary,
  UsageSummary,
  VltraChange,
  VltraSettings,
  VltraSnapshot
} from '#domain/Vltra'
import type { HostRange } from '#domain/Vltra'
import { Cause, Context, Effect, Layer, Option, Predicate, Queue, Schema, Stream } from 'effect'
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'

/** The link to Vltra dropped, or a read failed: the live query reconnects. */
export class VltraDisconnected extends Schema.TaggedError<VltraDisconnected>()(
  'VltraDisconnected',
  { reason: Schema.String }
) {}

const Version = Schema.Struct({ build: Schema.String })

const pairingPath = '/api/vltra/chat/pair'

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
    /** The user's settings (shortcuts, the snooze wake time), the same on every device. */
    readonly settings: Effect.Effect<VltraSettings, VltraDisconnected>
    /** The launcher's repos, folders and worktrees, with their PRs (`GET /api/vltra/launcher`). */
    readonly launcherList: Effect.Effect<LauncherList, VltraDisconnected>
    /** The client build the server serves now (`GET /api/vltra/version`): a deploy changes it. */
    readonly version: Effect.Effect<string, VltraDisconnected>
    /** Only a 401 means OpenCode rejected this browser's cookie. */
    readonly chatStatus: Effect.Effect<'paired' | 'signedOut' | 'unavailable'>
    /** Set the HttpOnly cookie and verify it on a separate request before reopening the chat. */
    readonly pairChat: Effect.Effect<boolean>
    /** The server's push key and the devices it pushes to (`GET /api/vltra/notifications`). */
    readonly notifications: Effect.Effect<PushSettings, VltraDisconnected>
    /** The subscription quotas (`GET /api/vltra/usage`, from the `usage` dashboard). */
    readonly usage: Effect.Effect<UsageSummary, VltraDisconnected>
    /** The host's load (`GET /api/vltra/host`); fails off Linux (`503`). */
    readonly host: Effect.Effect<HostSummary, VltraDisconnected>
    /**
     * The box's merges and test runs (`GET /api/vltra/merges`): `MergeQueueUnreachable` when the
     * server answers that `merge-queue` is down (its `503`), else as every read.
     */
    readonly merges: Effect.Effect<MergesStatus, VltraDisconnected | MergeQueueUnreachable>
    /** Who uses the host and the graph of `range` (`GET /api/vltra/host/usage?range=`). */
    readonly hostUsage: (range: HostRange) => Effect.Effect<HostUsage, VltraDisconnected>
    /**
     * A run's summary (`GET /api/vltra/sessions/:id/summary?idle=`): the latest answer of the run
     * that went idle at `idle`, for the phone's needs-you cards.
     */
    readonly runSummary: (
      sessionID: string,
      idle: number
    ) => Effect.Effect<SessionSummary, VltraDisconnected>
  }
>()('vltra/Vltra') {
  /** Over the page's `HttpClient` and the browser's `EventSource`, on the page's origin. */
  static readonly layerBrowser = Layer.effect(
    Vltra,
    Effect.gen(function* () {
      const raw = yield* HttpClient.HttpClient
      const client = HttpClient.filterStatusOk(raw)
      const chatStatus = raw.get(pairingPath).pipe(Effect.map(response => response.status))

      const read = <A, I>(path: string, schema: Schema.Codec<A, I>) =>
        HttpClientRequest.get(path).pipe(
          HttpClientRequest.setHeader('cache-control', 'no-store'),
          client.execute,
          Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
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

      return Vltra.of({
        snapshot: read('/api/vltra', VltraSnapshot),
        changes,
        settings: read('/api/vltra/settings', VltraSettings),
        launcherList: read('/api/vltra/launcher', LauncherList),
        version: Effect.map(read('/api/vltra/version', Version), ({ build }) => build),
        chatStatus: chatStatus.pipe(
          Effect.map(status => {
            if (status === 204) return 'paired'

            return status === 401 ? 'signedOut' : 'unavailable'
          }),
          Effect.timeout('6 seconds'),
          Effect.orElseSucceed((): 'unavailable' => 'unavailable')
        ),
        pairChat: HttpClientRequest.post(pairingPath).pipe(
          HttpClientRequest.bodyJsonUnsafe({}),
          client.execute,
          Effect.flatMap(response =>
            response.status === 204
              ? Effect.map(chatStatus, status => status === 204)
              : Effect.succeed(false)
          ),
          Effect.timeout('16 seconds'),
          Effect.orElseSucceed(() => false)
        ),
        notifications: read('/api/vltra/notifications', PushSettings),
        usage: read('/api/vltra/usage', UsageSummary),
        host: read('/api/vltra/host', HostSummary),
        merges: HttpClientRequest.get('/api/vltra/merges').pipe(
          raw.execute,
          Effect.flatMap(response =>
            response.status === 503
              ? Effect.flatMap(
                  HttpClientResponse.schemaBodyJson(MergesUnavailable)(response),
                  body => Effect.fail(new MergeQueueUnreachable({ reason: body.error }))
                )
              : Effect.flatMap(
                  HttpClientResponse.filterStatusOk(response),
                  HttpClientResponse.schemaBodyJson(MergesStatus)
                )
          ),
          Effect.mapError(error =>
            Predicate.isTagged(error, 'MergeQueueUnreachable')
              ? error
              : new VltraDisconnected({ reason: error.message })
          )
        ),
        hostUsage: range => read(`/api/vltra/host/usage?range=${range}`, HostUsage),
        runSummary: (sessionID, idle) =>
          read(
            `/api/vltra/sessions/${encodeURIComponent(sessionID)}/summary?idle=${idle}`,
            SessionSummary
          )
      })
    })
  )
}
