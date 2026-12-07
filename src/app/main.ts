import { Effect, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { Router } from 'effect/ui'
import { BrowserHost, BrowserRouter } from 'effect/ui/html'
import { App } from './App.ts'
import { AppRoute } from './routes.ts'

const container = document.getElementById('app')

if (container === null) throw new Error('index.html has no #app element')

/**
 * Platform Layers only: each component provides its own domain Layers. A tab switch is a history
 * entry in place, as the Next app's: no scroll to the top, no focus move, nothing announced.
 * DevTools come from the Vite plugin under `vite dev`.
 */
const Main = BrowserHost.mount(App, Router.props(AppRoute), container).pipe(
  Layer.provide([
    BrowserRouter.layer({ routes: AppRoute, scroll: false, focus: false, announce: false }),
    FetchHttpClient.layer
  ])
)

Layer.launch(Main).pipe(Effect.runFork)
