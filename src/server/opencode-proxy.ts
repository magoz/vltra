import { Effect, Layer, Predicate } from 'effect'
import {
  HttpClient,
  HttpClientRequest,
  HttpMethod,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse
} from 'effect/http'
import type { Headers, HttpServerError } from 'effect/http'
import * as Socket from 'effect/socket/Socket'
import { isSameOrigin } from '@/server/http/same-origin'

// Serves OpenCode's web UI and API from Vltra's own origin (DESIGN.md "Session panel"), as
// `proxy.ts` does under Next: bodies stream both ways (the event stream, pasted images, no size
// cap), WebSockets (terminals) are bridged frame by frame, and redirects and compression pass
// through untouched (the undici client neither follows nor decodes).

// Hop-by-hop headers (RFC 9110 §7.6.1) and `host`, which the client sets for the target.
const hopByHop: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'host'
])

// A WebSocket's handshake is the upstream client's own; only the request's other headers (the
// pairing cookie, `Origin`, the user agent) go to OpenCode.
const handshakeOnly: ReadonlySet<string> = new Set([
  ...hopByHop,
  'content-length',
  'sec-websocket-key',
  'sec-websocket-version',
  'sec-websocket-extensions',
  'sec-websocket-protocol'
])

/**
 * The headers OpenCode gets. OpenCode honours its pairing cookie only when `Origin` (if sent)
 * names its own host (`authorizedSessionCookie` in `server/src/middleware/authorization.ts`), so a
 * request from Vltra's own origin carries the target's origin instead; any other origin passes
 * through and OpenCode refuses the cookie, as it would without the proxy.
 */
export const forwardedHeaders = (
  headers: Headers.Headers,
  target: URL,
  drop: ReadonlySet<string> = hopByHop
) => {
  const forwarded: Record<string, string> = {}

  for (const [name, value] of Object.entries(headers)) {
    if (!drop.has(name)) forwarded[name] = value
  }

  const sameOrigin = isSameOrigin({ get: name => headers[name] ?? null })

  if (forwarded['origin'] !== undefined && sameOrigin) forwarded['origin'] = target.origin

  return forwarded
}

const upstreamUrl = (request: HttpServerRequest.HttpServerRequest, target: URL) =>
  new URL(request.url, target)

const isWebSocket = (request: HttpServerRequest.HttpServerRequest) =>
  request.headers['upgrade']?.toLowerCase() === 'websocket'

const badGateway = HttpServerResponse.text('OpenCode is unreachable', { status: 502 })

const proxyHttp = (request: HttpServerRequest.HttpServerRequest, target: URL) =>
  Effect.gen(function* () {
    const method = request.method

    if (!HttpMethod.isHttpMethod(method)) {
      return HttpServerResponse.text('Method not allowed', { status: 405 })
    }

    const client = yield* HttpClient.HttpClient
    const declaredLength = Number(request.headers['content-length'])

    const outgoing = HttpClientRequest.make(method)(upstreamUrl(request, target), {
      headers: forwardedHeaders(request.headers, target)
    })

    const withBody = HttpMethod.hasBody(method)
      ? HttpClientRequest.bodyStream(outgoing, request.stream, {
          contentType: request.headers['content-type'],
          contentLength: Number.isSafeInteger(declaredLength) ? declaredLength : undefined
        })
      : outgoing

    const response = yield* client.execute(withBody)

    return HttpServerResponse.fromClientResponse(response)
  }).pipe(
    Effect.catchTag('HttpClientError', error =>
      Effect.as(Effect.logWarning('OpenCode proxy request failed', error), badGateway)
    )
  )

// The code a side closed with, sent on to the other side; anything else (a reset, a failed dial)
// is 1011, an unexpected condition. 1005 and 1006 are never sent on the wire, so they become 1000.
const closeEventFor = (error: Socket.SocketError): Socket.CloseEvent => {
  const reason = error.reason

  if (!Predicate.isTagged(reason, 'SocketCloseError')) {
    return new Socket.CloseEvent(1011, 'OpenCode socket failed')
  }

  const code = reason.code === 1005 || reason.code === 1006 ? 1000 : reason.code

  return new Socket.CloseEvent(code, reason.closeReason)
}

// Pulls every batch from one side and writes it to the other, until the source ends; then closes
// the other side with the source's close code. Fails never: both directions end together.
const pipe = (from: Socket.Socket, to: Socket.Writer) =>
  Effect.gen(function* () {
    const { pull } = yield* from.reader

    while (true) {
      const frames = yield* pull

      yield* to.writeAll(frames)
    }
  }).pipe(
    Effect.scoped,
    Effect.catchTag('SocketError', error => Effect.ignore(to.write(closeEventFor(error))))
  )

const proxyWebSocket = (request: HttpServerRequest.HttpServerRequest, target: URL) =>
  Effect.gen(function* () {
    const url = upstreamUrl(request, target)

    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'

    const protocols = request.headers['sec-websocket-protocol']
      ?.split(',')
      .map(protocol => protocol.trim())
      .filter(protocol => protocol !== '')

    const upstream = yield* Socket.makeWebSocket(url.href, {
      headers: forwardedHeaders(request.headers, target, handshakeOnly),
      protocols,
      openTimeout: '10 seconds'
    })

    const downstream = yield* request.upgrade

    yield* Effect.scoped(
      Effect.gen(function* () {
        const toBrowser = yield* downstream.writer
        const toOpenCode = yield* upstream.writer

        // Whichever side ends first closes the other; then both pipes stop.
        yield* Effect.raceFirst(pipe(upstream, toBrowser), pipe(downstream, toOpenCode))
      })
    )

    return HttpServerResponse.empty()
  })

/** One handler for every OpenCode path: HTTP requests and WebSocket upgrades. */
export const proxyOpenCode =
  (target: URL) =>
  (
    request: HttpServerRequest.HttpServerRequest
  ): Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    HttpServerError.HttpServerError,
    HttpClient.HttpClient | Socket.WebSocketConstructor
  > =>
    isWebSocket(request) ? proxyWebSocket(request, target) : proxyHttp(request, target)

/**
 * Routes `paths` (every method) to OpenCode at `target`, with the HTTP client and WebSocket
 * constructor the layer is built with (one undici dispatcher for every request).
 */
export const openCodeProxyRoutes = (target: URL, paths: ReadonlyArray<HttpRouter.PathInput>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter
      const context = yield* Effect.context<HttpClient.HttpClient | Socket.WebSocketConstructor>()
      const handle = proxyOpenCode(target)

      for (const path of paths) {
        yield* router.add('*', path, request => Effect.provideContext(handle(request), context))
      }
    })
  )
