import { Effect, Option, Schema, Stream } from 'effect'
import { loadHostSummary, loadHostUsage } from '@/lib/data/vltra/host'
import { hostRangeParam } from '@/domain/HostHistory'
import { loadLauncher, suggestBranch, SuggestBranchInput } from '@/lib/data/vltra/launcher'
import { loadPushSettings } from '@/lib/data/vltra/push'
import { SessionSummaries, SessionSummaryInput } from '@/lib/data/vltra/session-detail'
import { loadSettings } from '@/lib/data/vltra/settings'
import { loadMerges } from '@/lib/data/vltra/merges'
import { MergesStatus } from '@/domain/Merges'
import type { MergesUnavailable } from '@/domain/Merges'
import { VltraStore } from '@/lib/data/vltra/store'
import {
  BranchSuggestion,
  HostSummary,
  HostUsage,
  LauncherList,
  PushSettings,
  SessionSummary,
  UsageSummary,
  VltraChange,
  VltraSettings,
  VltraSnapshot
} from '@/domain/Vltra'
import { loadUsage } from '@/lib/data/vltra/usage'
import { readJsonRequest } from '@/server/vltra-api/json-request'
import { toReadResponse } from '@/server/vltra-api/read-response'

// The Vltra API's reads (DESIGN.md "Vltra API"), each an Effect answering a `Response`: the Next
// route files and the Node server's router run the same programs.

const noStore = { 'cache-control': 'no-store' }

const json = <A>(body: A, status: number) => Response.json(body, { status, headers: noStore })

/** An encoding failure is a bug: logged, and a bare `500`. */
const internalError = (operation: string) => (error: Schema.SchemaError) =>
  Effect.logError(`${operation} failed`, error.message).pipe(
    Effect.as(json({ error: 'Internal error' }, 500))
  )

/** `GET /api/vltra`: projects → worktrees → root session rows, with counts and connection. */
export const snapshotResponse = Effect.flatMap(VltraStore, store => store.snapshot).pipe(
  Effect.flatMap(Schema.encodeEffect(VltraSnapshot)),
  Effect.map(body => json(body, 200)),
  Effect.withSpan('api.vltra.get'),
  Effect.catchTag('SchemaError', internalError('api.vltra.get'))
)

const heartbeat = Stream.tick('15 seconds').pipe(Stream.map(() => ': heartbeat\n\n'))

/**
 * `GET /api/vltra/events` (SSE): `vltra.changed` events with changed root rows. The first event
 * (`initial: true`) is sent once this stream is subscribed; clients load `GET /api/vltra` after
 * it (and after every reconnect), so no change can fall between the snapshot and the stream.
 */
export const eventsResponse = Effect.gen(function* () {
  const store = yield* VltraStore
  const context = yield* Effect.context<never>()
  const encodeChange = Schema.encodeEffect(VltraChange)

  const events = store.changes.pipe(
    Stream.mapEffect(change => encodeChange(change)),
    Stream.map(change => `event: vltra.changed\ndata: ${JSON.stringify(change)}\n\n`),
    Stream.catchTag('SchemaError', error =>
      Stream.fromEffect(Effect.logError('api.vltra.events encode failed', error.message)).pipe(
        Stream.drain
      )
    )
  )

  const body = Stream.merge(events, heartbeat, { haltStrategy: 'left' }).pipe(
    Stream.encodeText,
    Stream.toReadableStreamWith(context)
  )

  return new Response(body, {
    headers: {
      'cache-control': 'no-cache, no-transform',
      'content-type': 'text/event-stream',
      'x-accel-buffering': 'no',
      connection: 'keep-alive'
    }
  })
}).pipe(Effect.withSpan('api.vltra.events'))

/**
 * `GET /api/vltra/launcher`: git repositories on the host (the launcher roots and OpenCode's
 * projects) with their worktrees, owners, PR status and sessions, most recent agent activity
 * first. Shared with the terminal plugin, which decodes the same `LauncherList`.
 */
export const launcherResponse = loadLauncher.pipe(
  Effect.flatMap(Schema.encodeEffect(LauncherList)),
  Effect.map(body => json(body, 200)),
  Effect.withSpan('api.vltra.launcher'),
  Effect.catchTag('SchemaError', internalError('api.vltra.launcher'))
)

const decodeBranchBody = Schema.decodeUnknownEffect(Schema.fromJsonString(SuggestBranchInput))

/**
 * `POST /api/vltra/launcher/branch` `{ task }` → `{ branch, source: 'model' | 'fallback' }` (the
 * `suggestBranch` server action, for the terminal plugin). JSON only and same-origin, so a
 * non-browser client sends `Origin` with Vltra's own origin. It never fails on OpenCode's side: no
 * model, invalid output or no answer within 4 seconds give the fallback slug.
 */
export const branchResponse = (request: Request) =>
  Effect.gen(function* () {
    const input = yield* Effect.flatMap(readJsonRequest(request), decodeBranchBody)

    const suggestion = yield* Effect.flatMap(
      suggestBranch(input),
      Schema.encodeEffect(BranchSuggestion)
    )

    return json(suggestion, 200)
  }).pipe(
    Effect.withSpan('api.vltra.launcher.branch'),
    Effect.catchTags({
      CrossSiteRequestError: () => Effect.succeed(json({ error: 'Request rejected' }, 403)),
      NotJsonError: () => Effect.succeed(json({ error: 'JSON only' }, 415)),
      SchemaError: () => Effect.succeed(json({ error: 'Invalid request: { task }' }, 400))
    })
  )

/** `GET /api/vltra/host`: the host's load, memory, pressure and disk; `503` off Linux. */
export const hostResponse = loadHostSummary.pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.succeed(json({ error: 'unavailable' }, 503)),
      onSome: summary =>
        Effect.map(Schema.encodeEffect(HostSummary)(summary), body => json(body, 200))
    })
  ),
  Effect.withSpan('api.vltra.host'),
  Effect.catchTag('SchemaError', internalError('api.vltra.host'))
)

/**
 * `GET /api/vltra/host/usage?range=`: who uses the host, from the sampler's latest sample, and the
 * panel graph's range (`10m`, `30m`, `1h`, `24h`; absent: `10m`; else `400`). `503` until the
 * sampler has a sample (the first second after boot, or off Linux).
 */
export const hostUsageResponse = (request: Request) => {
  const range = hostRangeParam(new URL(request.url).searchParams.get('range'))

  if (range === undefined) {
    return Effect.succeed(json({ error: 'range must be 10m, 30m, 1h or 24h' }, 400))
  }

  return loadHostUsage(range).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(json({ error: 'unavailable' }, 503)),
        onSome: usage => Effect.map(Schema.encodeEffect(HostUsage)(usage), body => json(body, 200))
      })
    ),
    Effect.withSpan('api.vltra.host.usage'),
    Effect.catchTag('SchemaError', internalError('api.vltra.host.usage'))
  )
}

/**
 * `GET /api/vltra/merges`: the box's test runs and merges as one list, from `merge-queue`; `503`
 * while it is down or unreachable.
 */
export const mergesResponse = loadMerges.pipe(
  Effect.flatMap(Schema.encodeEffect(MergesStatus)),
  Effect.map(body => json(body, 200)),
  Effect.withSpan('api.vltra.merges'),
  Effect.catchTags({
    // `MergeQueue` logs it going down and up, not every read here.
    MergeQueueUnavailableError: error => {
      const body: MergesUnavailable = { unavailable: 'merge-queue', error: error.message }

      return Effect.succeed(json(body, 503))
    },
    SchemaError: internalError('api.vltra.merges')
  })
)

/** `GET /api/vltra/usage`: the subscription quotas, one pool per provider (the usage line). */
export const usageResponse = loadUsage.pipe(
  Effect.flatMap(Schema.encodeEffect(UsageSummary)),
  Effect.map(body => json(body, 200)),
  Effect.withSpan('api.vltra.usage'),
  Effect.catchTags({
    UsageUnavailableError: error =>
      Effect.logWarning('api.vltra.usage unavailable', error.message).pipe(
        Effect.as(json({ error: error.message }, 503))
      ),
    SchemaError: internalError('api.vltra.usage')
  })
)

/** `GET /api/vltra/settings`: shortcuts and snooze wake time, the same on every device. */
export const settingsResponse = loadSettings.pipe(
  Effect.flatMap(Schema.encodeEffect(VltraSettings)),
  Effect.map(body => json(body, 200)),
  Effect.withSpan('api.vltra.settings'),
  Effect.catchTag('SchemaError', internalError('api.vltra.settings'))
)

/** `GET /api/vltra/notifications`: the key browsers subscribe with, and the devices pushed to. */
export const notificationsResponse = loadPushSettings.pipe(
  Effect.flatMap(Schema.encodeEffect(PushSettings)),
  Effect.map(body => json(body, 200)),
  Effect.withSpan('api.vltra.notifications'),
  Effect.catchTag('SchemaError', internalError('api.vltra.notifications'))
)

/**
 * `GET /api/vltra/sessions/:id/summary?idle=`: a finished run's answer excerpt and change totals,
 * keyed by the run's `idle` time; served from the runtime's summary cache, and the browser may
 * keep it too, since `idle` pins the run.
 */
export const summaryResponse = (request: Request, sessionID: string) =>
  Schema.decodeUnknownEffect(SessionSummaryInput)({
    sessionID,
    idle: new URL(request.url).searchParams.get('idle') ?? ''
  }).pipe(
    Effect.flatMap(input => Effect.flatMap(SessionSummaries, summaries => summaries.get(input))),
    Effect.flatMap(Schema.encodeEffect(SessionSummary)),
    toReadResponse('api.vltra.session.summary', 'private, max-age=3600')
  )

/** `GET /api/vltra/version`: the build this server runs; an open page reloads on another. */
export const versionResponse = (build: string) => json({ build }, 200)
