import { Effect, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { KeyValueStore } from 'effect/persistence'
import { BrowserHost, BrowserRouter } from 'effect/ui/html'
import { App, appProps } from './App.ts'
import { AppRpcClient } from './rpc/AppRpcClient.ts'
import { AppRoute } from './routes.ts'

const container = document.getElementById('app')

if (container === null) throw new Error('index.html has no #app element')

/**
 * Platform Layers only: each component provides its own domain Layers. A tab switch is a history
 * entry in place, as the Next app's: no scroll to the top, no focus move, nothing announced.
 * DevTools come from the Vite plugin under `vite dev`.
 */
const Main = BrowserHost.mount(App, appProps, container).pipe(
  Layer.provide([
    BrowserRouter.layer({ routes: AppRoute, scroll: false, focus: false, announce: false }),
    AppRpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
    FetchHttpClient.layer,
    KeyValueStore.layerStorage(() => window.localStorage)
  ])
)

Layer.launch(Main).pipe(Effect.runFork)
