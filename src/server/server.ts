import { createServer } from 'node:http'
import { NodeHttpClient, NodeHttpServer } from '@effect/platform-node'
import * as NodeWS from '@effect/platform-node/NodeWS'
import { Layer } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import { VltraLayer } from '@/lib/runtime/vltra-runtime'
import { openCodeProxyRoutes } from '@/server/opencode-proxy'
import { vltraApiRoutes } from '@/server/vltra-api/routes'

/**
 * OpenCode's root paths (its built `index.html`, chunks and `public/`, v2.2.6), proxied to the
 * service so the chat iframe is same-origin (DESIGN.md "Session panel"). The same list as
 * `proxy.ts`'s matcher (Next reads that one statically) until the Next app goes; `/api/vltra/*`
 * is Vltra's.
 */
export const openCodePaths: ReadonlyArray<HttpRouter.PathInput> = [
  '/api/*',
  '/auth',
  '/auth/*',
  '/server/*',
  '/session/*',
  '/new-session',
  '/settings',
  '/settings/*',
  '/btw/*',
  '/_server/*',
  '/_assets/*',
  '/assets/*',
  '/icons/*',
  '/site.webmanifest',
  '/oc-theme-preload.js',
  '/ghostty-vt.wasm'
]

// An unknown Vltra API path is Vltra's 404, never OpenCode's (`/api/*` would take it).
const vltraNotFound = HttpRouter.add(
  '*',
  '/api/vltra/*',
  HttpServerResponse.jsonUnsafe({ error: 'Not found' }, { status: 404 })
)

export type ServerOptions = {
  readonly host: string
  readonly port: number
  /** The OpenCode service the chat's paths are proxied to. */
  readonly openCode: URL
  /** The build this server runs (`/api/vltra/version`). */
  readonly build: string
}

/** The routes: the Vltra API on the runtime's services, the OpenCode proxy, Vltra's 404s. */
export const serverRoutes = (options: Pick<ServerOptions, 'openCode' | 'build'>) =>
  Layer.mergeAll(
    vltraApiRoutes(options.build),
    vltraNotFound,
    openCodeProxyRoutes(options.openCode, openCodePaths).pipe(
      Layer.provide([NodeHttpClient.layerUndici, NodeWS.layerWebSocketConstructor])
    )
  )

/**
 * Vltra's server: the routes over one `VltraLayer` (the watcher, notifier and host sampler forked
 * for its lifetime). On shutdown the server stops taking requests, sends open WebSockets a close
 * frame and gives connections 2 s (the chat's proxied streams never end on their own), then the
 * layer stops the watcher and saves the host's history, within `main.ts`'s 3 s deadline.
 */
export const VltraServer = (options: ServerOptions) =>
  HttpRouter.serve(serverRoutes(options)).pipe(
    Layer.provide(VltraLayer),
    Layer.provideMerge(
      NodeHttpServer.layer(createServer, {
        host: options.host,
        port: options.port,
        gracefulShutdownTimeout: '2 seconds'
      })
    )
  )
