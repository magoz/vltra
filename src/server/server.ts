import { createServer } from 'node:http'
import { NodeHttpClient, NodeHttpServer } from '@effect/platform-node'
import * as NodeWS from '@effect/platform-node/NodeWS'
import { Cause, Effect, Layer } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import { VltraLayer } from '@/lib/runtime/vltra-runtime'
import { chatPairingRoutes } from '@/server/chat-pairing'
import { clientFilesRoutes } from '@/server/client-files'
import { openCodePaths } from '@/server/opencode-paths'
import { openCodeProxyRoutes } from '@/server/opencode-proxy'
import { rpcRoutes } from '@/server/rpc/rpc-routes'
import { vltraApiRoutes } from '@/server/vltra-api/routes'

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
  /**
   * The client build it serves (`/api/vltra/version`), read on each ask: a deploy replaces the
   * files (and the id with them) before the server restarts, so a page that loads the new
   * `index.html` meanwhile does not reload over and over.
   */
  readonly build: Effect.Effect<string>
  /** The client build's folder (`dist/client`), served beside the API. */
  readonly client: string
}

/**
 * The routes: the Vltra API on the runtime's services, the OpenCode proxy, Vltra's 404s, and the
 * client's files for every other path.
 */
export const serverRoutes = (options: Pick<ServerOptions, 'openCode' | 'build' | 'client'>) =>
  Layer.mergeAll(
    vltraApiRoutes(options.build),
    rpcRoutes,
    vltraNotFound,
    // The published session link opens our Rune panel, not the service's standalone web app.
    HttpRouter.add(
      'GET',
      '/server/:key/session/:id',
      Effect.gen(function* () {
        const { id } = yield* HttpRouter.params

        return HttpServerResponse.redirect(`/?session=${encodeURIComponent(id ?? '')}`)
      })
    ),
    clientFilesRoutes(options.client),
    Layer.merge(
      chatPairingRoutes(options.openCode),
      openCodeProxyRoutes(options.openCode, openCodePaths)
    ).pipe(Layer.provide([NodeHttpClient.layerUndici, NodeWS.layerWebSocketConstructor]))
  )

// Effect's server carries some answers as failures, a response its defect or error
// (`HttpServerError.causeResponse`): a browser that went away (499), a stream it stopped reading
// (200). Those are answers; a defect or an error that is no such answer, and a 5xx, are logged.
const isFailure = <E>(reason: Cause.Reason<E>) => {
  if (Cause.isInterruptReason(reason)) return false

  const value = Cause.isDieReason(reason) ? reason.defect : reason.error

  return !(HttpServerResponse.isHttpServerResponse(value) && value.status < 500)
}

const logFailures = <A, E, R>(handle: Effect.Effect<A, E, R>) =>
  Effect.tapCause(handle, cause =>
    cause.reasons.some(isFailure) ? Effect.logError('Request failed', cause) : Effect.void
  )

/**
 * Vltra's server: the routes over one `VltraLayer` (the watcher, notifier and host sampler forked
 * for its lifetime). On shutdown the server stops taking requests, sends open WebSockets a close
 * frame and gives connections 2 s (the chat's proxied streams never end on their own), then the
 * layer stops the watcher and saves the host's history, within `main.ts`'s 3 s deadline.
 */
export const VltraServer = (options: ServerOptions) =>
  HttpRouter.serve(serverRoutes(options), {
    // No line per response: the chat's proxied OpenCode calls alone are hundreds a minute (as
    // under Next, which logged none). A request that fails still logs; a browser that went away
    // (an interruption) does not.
    disableLogger: true,
    middleware: logFailures
  }).pipe(
    Layer.provide(VltraLayer),
    Layer.provideMerge(
      NodeHttpServer.layer(createServer, {
        host: options.host,
        port: options.port,
        gracefulShutdownTimeout: '2 seconds'
      })
    )
  )
