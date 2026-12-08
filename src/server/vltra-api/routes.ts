import { Effect, Layer } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import type { VltraServices } from '@/lib/runtime/vltra-runtime'
import {
  dismissLaunchResponse,
  launchResponse,
  markHandledResponse,
  openCheckoutResponse,
  reopenResponse
} from '@/server/vltra-api/mutations'
import {
  branchResponse,
  eventsResponse,
  hostResponse,
  hostUsageResponse,
  launcherResponse,
  notificationsResponse,
  settingsResponse,
  snapshotResponse,
  summaryResponse,
  mergesResponse,
  usageResponse,
  versionResponse
} from '@/server/vltra-api/reads'
import { statsResponse } from '@/server/vltra-api/stats'
import { GitHubStats } from '@/lib/data/vltra/github-stats'
import { Stats } from '@/lib/data/vltra/stats'
import { MergedPulls, PromptsByProject, StatsHours, StatsReport } from '@/domain/Vltra'

/** A Vltra API route's program: the web request and its path's `:id`, answered with a `Response`. */
type Program = (request: Request, id: string) => Effect.Effect<Response, never, VltraServices>

type VltraRoute = {
  readonly method: 'GET' | 'POST'
  readonly path: HttpRouter.PathInput
  readonly program: Program
}

/**
 * Every route of the Vltra API (DESIGN.md "Vltra API"): the page's reads and the terminal plugin's
 * JSON mutations, each the same program the Next route file runs. `build` reads the client build
 * this server serves (`/api/vltra/version`).
 */
export const vltraRoutes = (build: Effect.Effect<string>): ReadonlyArray<VltraRoute> => [
  { method: 'GET', path: '/api/vltra', program: () => snapshotResponse },
  { method: 'GET', path: '/api/vltra/events', program: () => eventsResponse },
  { method: 'GET', path: '/api/vltra/launcher', program: () => launcherResponse },
  { method: 'POST', path: '/api/vltra/launcher/branch', program: branchResponse },
  { method: 'POST', path: '/api/vltra/launches', program: launchResponse },
  { method: 'POST', path: '/api/vltra/launches/:id/dismiss', program: dismissLaunchResponse },
  { method: 'POST', path: '/api/vltra/checkouts/open', program: openCheckoutResponse },
  { method: 'POST', path: '/api/vltra/sessions/:id/handled', program: markHandledResponse },
  { method: 'POST', path: '/api/vltra/sessions/:id/reopen', program: reopenResponse },
  { method: 'GET', path: '/api/vltra/sessions/:id/summary', program: summaryResponse },
  { method: 'GET', path: '/api/vltra/host', program: () => hostResponse },
  { method: 'GET', path: '/api/vltra/host/usage', program: hostUsageResponse },
  { method: 'GET', path: '/api/vltra/usage', program: () => usageResponse },
  { method: 'GET', path: '/api/vltra/merges', program: () => mergesResponse },
  { method: 'GET', path: '/api/vltra/settings', program: () => settingsResponse },
  { method: 'GET', path: '/api/vltra/notifications', program: () => notificationsResponse },
  {
    method: 'GET',
    path: '/api/vltra/stats',
    program: request =>
      statsResponse(
        request,
        'api.vltra.stats',
        query => Effect.flatMap(Stats, stats => stats.report(query)),
        StatsReport
      )
  },
  {
    method: 'GET',
    path: '/api/vltra/stats/projects',
    program: request =>
      statsResponse(
        request,
        'api.vltra.stats.projects',
        query => Effect.flatMap(Stats, stats => stats.promptsByProject(query)),
        PromptsByProject
      )
  },
  {
    method: 'GET',
    path: '/api/vltra/stats/hours',
    program: request =>
      statsResponse(
        request,
        'api.vltra.stats.hours',
        query => Effect.flatMap(Stats, stats => stats.hours(query)),
        StatsHours
      )
  },
  {
    method: 'GET',
    path: '/api/vltra/stats/github',
    program: request =>
      statsResponse(
        request,
        'api.vltra.stats.github',
        query => Effect.flatMap(GitHubStats, github => github.merged(query)),
        MergedPulls
      )
  },
  {
    method: 'GET',
    path: '/api/vltra/version',
    program: () => Effect.map(build, versionResponse)
  }
]

const badRequest = Response.json({ error: 'Invalid request' }, { status: 400 })

/**
 * Mounts the Vltra API on the server's router with the runtime's services (one `VltraLayer`, the
 * layer this is built with). Each request reaches its program as a web `Request`; the `Response`
 * goes out as is (`raw`), so the event stream is never buffered. A browser that goes away
 * interrupts its program (a Stats read stops).
 */
export const vltraApiRoutes = (build: Effect.Effect<string>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter
      const services = yield* Effect.context<VltraServices>()

      for (const route of vltraRoutes(build)) {
        yield* router.add(route.method, route.path, request =>
          Effect.gen(function* () {
            const { id } = yield* HttpRouter.params
            const web = yield* HttpServerRequest.toWeb(request)
            const response = yield* route.program(web, id ?? '')

            return HttpServerResponse.fromWeb(response, { raw: true })
          }).pipe(
            Effect.catchTag('RequestParseError', () =>
              Effect.succeed(HttpServerResponse.fromWeb(badRequest.clone()))
            ),
            Effect.provideContext(services)
          )
        )
      }
    })
  )
