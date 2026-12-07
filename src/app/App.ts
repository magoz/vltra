import type { LiveVltra } from '#domain/Board'
import { linkStatus } from '#domain/LinkStatus'
import type { LinkStatus } from '#domain/LinkStatus'
import { countRows } from '#domain/SessionState'
import type { VltraCounts } from '#domain/Vltra'
import type { VltraScreen } from '#domain/VltraHref'
import { Clock, Duration, Layer, Schema, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Router, Subscription, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { VltraHeader } from './components/VltraHeader.ts'
import { FollowVltra } from './queries/FollowVltra.ts'
import { AppRoute, screenOf } from './routes.ts'
import type { DashboardRoute } from './routes.ts'
import { Vltra } from './vltra/services/Vltra.ts'

/** How often the clock is read again (relative times, stuck rows, snoozes waking). */
export const clockTick = Duration.seconds(30)

/** No sessions: the count line is empty until the vltra loads. */
const noCounts: VltraCounts = {
  blocked: 0,
  finished: 0,
  snoozed: 0,
  working: 0,
  stuck: 0,
  waiting: 0,
  subagents: 0,
  handled: 0
}

type LiveResult = AsyncResult.AsyncResult<LiveVltra, never>

/**
 * The browser's link (live once the stream answered and not reconnecting) with OpenCode's, as the
 * last vltra says.
 */
export const linkOf = (result: LiveResult): LinkStatus =>
  AsyncResult.isSuccess(result)
    ? linkStatus(result.waiting ? 'reconnecting' : 'live', result.value.connection)
    : linkStatus('reconnecting', {
        status: 'connecting',
        since: 0,
        failures: 0
      })

/** The header's counts: every root row by its state now (`countRows`), none until both load. */
export const countsOf = (result: LiveResult, now: number | null): VltraCounts =>
  AsyncResult.isSuccess(result) && now !== null
    ? countRows(Array.from(result.value.rows.values()), now)
    : noCounts

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  TickedClock: { now: Schema.Number }
})

const tabNames: Record<VltraScreen, string> = {
  agents: 'Agents',
  projects: 'Projects',
  stats: 'Stats',
  settings: 'Settings'
}

const AppDef = Html.component({
  name: 'App',
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute, now: Schema.NullOr(Schema.Number) }),
  message: AppMessage,
  queries: { live: { query: FollowVltra, args: () => ({}) } },
  // The route is the URL's and the clock the machine's: a restored Model would hold neither.
  restore: false
})

/** A tab's body. PLACEHOLDER: each tab is its own slice (plans/effect-ui-port.md, phase 3). */
const TabBody = AppDef.fragment((h, screen: VltraScreen) =>
  h.div
    .attr('data-placeholder', screen)
    .class('text-muted-foreground flex flex-1 items-center justify-center p-8')
    .children(`${tabNames[screen]} comes in a later slice.`)
)

/** The dashboard: the header around the tab showing. */
const Dashboard = AppDef.fragment((h, route: DashboardRoute, now: number | null) =>
  h.div.class('flex min-h-dvh flex-col font-mono text-sm lg:h-dvh').children(
    VltraHeader(h, {
      route,
      counts: countsOf(h.queries.live, now),
      link: linkOf(h.queries.live)
    }),
    h.main
      .class('flex min-h-0 flex-1 flex-col max-lg:pb-[calc(3.5rem+env(safe-area-inset-bottom))]')
      .children(TabBody(h, screenOf(route)))
  )
)

/** A path the app does not have. */
const NotFound = AppDef.fragment(h =>
  h.main
    .class('flex min-h-dvh flex-col items-center justify-center gap-3 font-mono text-sm')
    .children(
      h.h1.children('This page could not be found.'),
      h.a
        .attr('href', AppRoute.Dashboard.href())
        .class('text-muted-foreground hover:text-foreground underline underline-offset-4')
        .children('Back to Vltra')
    )
)

/**
 * The app's root: the route (`?view=`, `?project=`, `?session=`, Stats' range), the clock, and
 * the live vltra (one event stream for the page, `FollowVltra`).
 */
export const AppNoDeps = AppDef.make({
  init: $ => ({ route: $.props.route, now: null }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
    TickedClock: ($, { now }) => $.evolve({ now })
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, route => AppMessage.ChangedRoute({ route })),
    Subscription.make(
      'clock',
      Stream.tick(clockTick).pipe(
        Stream.mapEffect(() => Clock.currentTimeMillis),
        Stream.map(now => AppMessage.TickedClock({ now }))
      )
    )
  ],
  view: (h, model) =>
    AppRoute.match(model.route, {
      Dashboard: route => Dashboard(h, route, model.now),
      NotFound: () => NotFound(h)
    })
})

export const App = AppNoDeps.pipe(
  Component.provide(FollowVltra.layer.pipe(Layer.provide(Vltra.layerBrowser)))
)
