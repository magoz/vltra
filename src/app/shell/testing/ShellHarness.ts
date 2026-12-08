import { HostRange } from '#domain/Vltra'
import { Effect, Layer, Predicate, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Component, Router } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { TestGlobalEvents, TestHtmlHost } from 'effect/ui/html/testing'
import { Toaster } from 'effect/ui/kit'
import { Locator, TestHost } from 'effect/ui/testing'
import { Toasts } from '../../kit/Toast.ts'
import { ToastActions } from '../../kit/ToastAction.ts'
import type { Launches } from '../../launches/services/Launches.ts'
import type { Page } from '../../page/Page.ts'
import type { Projects } from '../../projects/services/Projects.ts'
import type { BrowserPush } from '../../push/services/BrowserPush.ts'
import type { Sessions } from '../../sessions/services/Sessions.ts'
import type { UserSettings } from '../../settings/services/UserSettings.ts'
import type { Vltra } from '../../vltra/services/Vltra.ts'
import { StatsReadFailed, StatsReads } from '../../stats/services/StatsReads.ts'
import { AppRoute } from '../../routes.ts'
import { shellLayer, ShellNoDeps } from '../Shell.ts'

// The shell as the root draws it, for Plays: inside the toasts, with the toasts' actions and their
// Toaster, every service in memory (the vltra, the writes, the launches, push, the window).

/** The page's build in the harness (`MemoryVltra` serves `build-1` until a test deploys). */
export const pageBuild = 'build-1'

/** Every service the shell's Commands and queries use. */
export type ShellServices =
  | Sessions
  | Vltra
  | Launches
  | BrowserPush
  | Page
  | UserSettings
  | Projects

/** Stats' reads in a test that does not show Stats: each fails. */
const noStatsReads = Layer.succeed(
  StatsReads,
  StatsReads.of({
    report: () => Effect.fail(new StatsReadFailed({ message: 'not in this test' })),
    hours: () => Effect.fail(new StatsReadFailed({ message: 'not in this test' })),
    projects: () => Effect.fail(new StatsReadFailed({ message: 'not in this test' })),
    github: () => Effect.fail(new StatsReadFailed({ message: 'not in this test' }))
  })
)

export const harnessOf = (
  services: Layer.Layer<ShellServices>,
  stats: Layer.Layer<StatsReads> = noStatsReads
) => {
  const Shell = ShellNoDeps.pipe(Component.provide(shellLayer(Layer.merge(services, stats))))

  return Html.component({
    name: 'ShellHarness',
    props: Schema.Struct({ route: AppRoute, hostRange: HostRange, phone: Schema.Boolean }),
    model: Schema.Null,
    message: Schema.Never
  })
    .make({
      init: () => null,
      update: $ => $.model,
      view: h =>
        Toasts(h, {
          children: [
            Predicate.isTagged(h.props.route, 'Dashboard') &&
              Shell(h, {
                props: {
                  route: h.props.route,
                  openSection: null,
                  build: pageBuild,
                  mac: false,
                  hostRange: h.props.hostRange,
                  phone: h.props.phone,
                  timeZone: 'UTC'
                }
              })
          ]
        })
    })
    .pipe(Component.provide(Layer.mergeAll(Toaster.layer, ToastActions.layer)))
}

/** What the entry module provides: the memory router at `url`, storage, the host, document keys. */
export const shellPlatform = (url = '/') =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    KeyValueStore.layerMemory,
    TestGlobalEvents.layer,
    TestHtmlHost.layer()
  ).pipe(Layer.provideMerge(TestHost.layer()))

export const currentUrl = Effect.map(Router.Router, router => router.location().url)

export const card = (sessionID: string) => Locator.attr('data-session', sessionID)
