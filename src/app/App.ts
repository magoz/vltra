import { Effect, Layer, Predicate, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Component, Router, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Toaster } from 'effect/ui/kit'
import { Toasts } from './kit/Toast.ts'
import { ToastActions } from './kit/ToastAction.ts'
import { agentsSections } from '#domain/Board'
import { HostRange } from '#domain/Vltra'
import { isMac } from './keys/InstalledApp.ts'
import { phoneQuery } from './page/PhoneLayout.ts'
import { ShellPage } from './Pages.ts'
import { AppRoute } from './routes.ts'
import { hostRangeKey, storedHostRange } from './shell/HostRangeStore.ts'
import { openSectionKey, sectionOf } from './shell/OpenSection.ts'

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute }
})

export const AppProps = Schema.Struct({
  route: AppRoute,
  /** The docked section this browser left open on Agents (`vltra.agents.section`). */
  openSection: Schema.NullOr(Schema.Literals(agentsSections)),
  /** The client build the page runs (`index.html`'s `vltra-build`), `null` without one. */
  build: Schema.NullOr(Schema.String),
  /** A Mac (`⌃` free, `⌘` edits): the keys' chords. */
  mac: Schema.Boolean,
  /** The host graph's range this browser kept (`vltra.host.range`). */
  hostRange: HostRange,
  /** The phone layout, measured before the first paint (`phoneQuery`). */
  phone: Schema.Boolean,
  /** The browser's time zone, which Stats' days and hours follow. */
  timeZone: Schema.String
})

/** The build `index.html` names (the client build writes it; `vite dev` serves `development`). */
const pageBuild = Effect.sync(
  () => document.querySelector('meta[name="vltra-build"]')?.getAttribute('content') ?? null
)

/**
 * The root's props, read before it mounts: the URL's route, what this browser kept (a refused
 * storage keeps nothing), the page's build and the platform.
 */
export const appProps = Effect.gen(function* () {
  const route = yield* Router.currentRoute(AppRoute)
  const store = yield* KeyValueStore.KeyValueStore
  const stored = yield* store.get(openSectionKey).pipe(Effect.orElseSucceed(() => undefined))
  const range = yield* store.get(hostRangeKey).pipe(Effect.orElseSucceed(() => undefined))

  return {
    route,
    openSection: sectionOf(stored),
    build: yield* pageBuild,
    mac: isMac(navigator.userAgent),
    hostRange: storedHostRange(range),
    phone: window.matchMedia(phoneQuery).matches,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
  }
})

/**
 * The shell's place while its chunk loads (the page's ground, marked `data-lazy-fallback`), or
 * what failed: a chunk that will not load says so (a deploy's reloads once, `PreloadReload.ts`).
 */
const shellFallback = <M>(h: Html.H<M>, failed: boolean) =>
  failed
    ? h.p
        .attr('role', 'alert')
        .class('text-muted-foreground p-8 font-mono text-sm')
        .children("Couldn't load Vltra. Reload to try again.")
    : h.div
        .attrs({ 'aria-busy': 'true', 'data-lazy-fallback': '' })
        .class('bg-background min-h-dvh')

/** A path the app does not have. */
const NotFound = <M>(h: Html.H<M>) =>
  h.main
    .class('flex min-h-dvh flex-col items-center justify-center gap-3 font-mono text-sm')
    .children(
      h.h1.children('This page could not be found.'),
      h.a
        .attr('href', AppRoute.Dashboard.href())
        .class('text-muted-foreground hover:text-foreground underline underline-offset-4')
        .children('Back to Vltra')
    )

/**
 * The app's root: the route, and the toasts around the page (`Toasts`): the dashboard (`Shell`,
 * the one page and its tabs) or a page that does not exist.
 */
export const AppNoDeps = Html.component({
  name: 'App',
  props: AppProps,
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage,
  // The route is the URL's: a restored Model would not hold it.
  restore: false
}).make({
  init: $ => ({ route: $.props.route }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route })
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, route => AppMessage.ChangedRoute({ route }))
  ],
  view: (h, model) =>
    Toasts(h, {
      children: [
        Predicate.isTagged(model.route, 'Dashboard')
          ? ShellPage(h, {
              props: {
                route: model.route,
                openSection: h.props.openSection,
                build: h.props.build,
                mac: h.props.mac,
                hostRange: h.props.hostRange,
                phone: h.props.phone,
                timeZone: h.props.timeZone
              },
              fallback: result => shellFallback(h, Predicate.isTagged(result, 'Failure'))
            })
          : NotFound(h)
      ]
    })
})

export const App = AppNoDeps.pipe(
  Component.provide(Layer.mergeAll(Toaster.layer, ToastActions.layer))
)
