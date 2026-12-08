import { Effect, Layer } from 'effect'
import { FetchHttpClient, HttpClient } from 'effect/http'
import { KeyValueStore } from 'effect/persistence'
import { BrowserHost, BrowserRouter } from 'effect/ui/html'
import { App, appProps } from './App.ts'
import { reloadAfterPreloadError } from './PreloadReload.ts'
import { AppRpcClient } from './rpc/AppRpcClient.ts'
import { AppRoute } from './routes.ts'
import { trackInput } from './sessions/KeyboardFocus.ts'

// Whether `url` answers now (false offline): a reload would load it.
const pageAnswers = (url: string) =>
  HttpClient.head(url, { headers: { accept: 'text/html' } }).pipe(
    Effect.map(response => response.status >= 200 && response.status < 300),
    Effect.timeout('5 seconds'),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { cache: 'no-store' }),
    Effect.orElseSucceed(() => false)
  )

// A chunk the browser could not load (a deploy replaced it): reload the page, which loads the new
// build, at most once per build and only while the server answers (`PreloadReload.ts`, o-o's);
// else the page shows its load failure.
window.addEventListener('vite:preloadError', () => {
  reloadAfterPreloadError({
    build: import.meta.url,
    answers: pageAnswers(window.location.href),
    reload: Effect.sync(() => window.location.reload())
  }).pipe(
    // Blocked storage fails the Layer: nothing would bound the reloads, so none.
    Effect.provide(KeyValueStore.layerStorage(() => window.sessionStorage)),
    Effect.runFork
  )
})

// The last key and click, from the start: a session a key opens keeps the focus in Vltra.
trackInput()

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
