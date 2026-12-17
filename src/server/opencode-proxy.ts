import { Effect, Layer, Predicate } from 'effect'
import {
  HttpClient,
  HttpClientRequest,
  HttpMethod,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse
} from 'effect/http'
import type { NonEmptyReadonlyArray } from 'effect/Array'
import type { HttpServerError } from 'effect/http'
import * as Socket from 'effect/socket/Socket'
import { openCodeWebUrl } from '@/lib/data/vltra/store'
import { chatAuthorization } from '@/server/chat-credentials'
import { isSameOrigin } from '@/server/http/same-origin'

// Serves OpenCode's API from Vltra's own origin. Bodies stream both ways (the event stream, pasted images, no size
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
  'host',
  'cookie'
])

// A WebSocket's handshake is the upstream client's own; only the request's other headers (the
// authorization, `Origin`, the user agent) go to OpenCode.
const handshakeOnly: ReadonlySet<string> = new Set([
  ...hopByHop,
  'content-length',
  'sec-websocket-key',
  'sec-websocket-version',
  'sec-websocket-extensions',
  'sec-websocket-protocol'
])

// Cookies end here. Prefer explicit client credentials (including ocb) to browser pairing.
const forwardedHeaders = (
  request: HttpServerRequest.HttpServerRequest,
  target: URL,
  web: URL,
  drop: ReadonlySet<string> = hopByHop
) => {
  const headers = request.headers
  const forwarded: Record<string, string> = {}

  for (const [name, value] of Object.entries(headers)) {
    if (!drop.has(name)) forwarded[name] = value
  }

  const sameOrigin = isSameOrigin({ get: name => headers[name] ?? null })

  if (forwarded['origin'] !== undefined && sameOrigin) forwarded['origin'] = target.origin

  if (forwarded['authorization'] === undefined && request.url.startsWith('/api/')) {
    const authorization = chatAuthorization(request, web)

    if (authorization !== undefined) forwarded['authorization'] = authorization
  }

  return forwarded
}

const upstreamUrl = (request: HttpServerRequest.HttpServerRequest, target: URL) =>
  new URL(request.url, target)

const isWebSocket = (request: HttpServerRequest.HttpServerRequest) =>
  request.headers['upgrade']?.toLowerCase() === 'websocket'

const badGateway = HttpServerResponse.text('OpenCode is unreachable', { status: 502 })

const proxyHttp = (request: HttpServerRequest.HttpServerRequest, target: URL, web: URL) =>
  Effect.gen(function* () {
    const method = request.method

    if (!HttpMethod.isHttpMethod(method)) {
      return HttpServerResponse.text('Method not allowed', { status: 405 })
    }

    const client = yield* HttpClient.HttpClient
    const declaredLength = Number(request.headers['content-length'])

    const outgoing = HttpClientRequest.make(method)(upstreamUrl(request, target), {
      headers: forwardedHeaders(request, target, web)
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
    Effect.catchTag('HttpClientError', () =>
      Effect.as(Effect.logWarning('OpenCode proxy request failed'), badGateway)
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

// Writes every batch `pull` gives to the other side, until the source ends; then closes the other
// side with the source's close code. Fails never: both directions end together.
const forward = (
  pull: Effect.Effect<NonEmptyReadonlyArray<string | Uint8Array>, Socket.SocketError>,
  to: Socket.Writer
) =>
  Effect.forever(Effect.flatMap(pull, frames => to.writeAll(frames))).pipe(
    Effect.catchTag('SocketError', error => Effect.ignore(to.write(closeEventFor(error))))
  )

// The same from a socket not read yet (the browser's): its reader for as long as it forwards.
const pipe = (from: Socket.Socket, to: Socket.Writer) =>
  Effect.scoped(Effect.flatMap(from.reader, reader => forward(reader.pull, to))).pipe(
    Effect.catchTag('SocketError', error => Effect.ignore(to.write(closeEventFor(error))))
  )

// OpenCode refused the socket (a stale ticket, its auth) or is down: the browser's upgrade is
// answered as an HTTP error, never opened then closed.
const refusedSocket = HttpServerResponse.text('OpenCode refused the WebSocket', { status: 502 })

const proxyWebSocket = (request: HttpServerRequest.HttpServerRequest, target: URL, web: URL) =>
  Effect.gen(function* () {
    const url = upstreamUrl(request, target)

    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'

    const protocols = request.headers['sec-websocket-protocol']
      ?.split(',')
      .map(protocol => protocol.trim())
      .filter(protocol => protocol !== '')

    const upstream = yield* Socket.makeWebSocket(url.href, {
      headers: forwardedHeaders(request, target, web, handshakeOnly),
      protocols,
      openTimeout: '10 seconds'
    })

    return yield* Effect.scoped(
      Effect.gen(function* () {
        // Dialled and open before the browser's upgrade: a refusal is still an HTTP answer.
        const fromOpenCode = yield* upstream.reader
        const downstream = yield* request.upgrade
        const toBrowser = yield* downstream.writer
        const toOpenCode = yield* upstream.writer

        // Whichever side ends first closes the other; then both stop.
        yield* Effect.raceFirst(forward(fromOpenCode.pull, toBrowser), pipe(downstream, toOpenCode))

        return HttpServerResponse.empty()
      })
    ).pipe(
      Effect.catchTag('SocketError', () =>
        Effect.as(Effect.logWarning('OpenCode refused a WebSocket'), refusedSocket)
      )
    )
  })

/** One handler for every OpenCode path: HTTP requests and WebSocket upgrades. */
export const proxyOpenCode =
  (target: URL, web: URL) =>
  (
    request: HttpServerRequest.HttpServerRequest
  ): Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    HttpServerError.HttpServerError,
    HttpClient.HttpClient | Socket.WebSocketConstructor
  > => {
    if (URL.parse(request.url, target)?.origin !== target.origin) {
      return Effect.succeed(HttpServerResponse.empty({ status: 400 }))
    }

    return isWebSocket(request)
      ? proxyWebSocket(request, target, web)
      : proxyHttp(request, target, web)
  }

/**
 * Routes `paths` (every method) to OpenCode at `target`, with the HTTP client and WebSocket
 * constructor the layer is built with (one undici dispatcher for every request).
 */
export const openCodeProxyRoutes = (target: URL, paths: ReadonlyArray<HttpRouter.PathInput>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter
      const context = yield* Effect.context<HttpClient.HttpClient | Socket.WebSocketConstructor>()
      const handle = proxyOpenCode(target, yield* openCodeWebUrl.pipe(Effect.orDie))

      for (const path of paths) {
        yield* router.add('*', path, request => Effect.provideContext(handle(request), context))
      }
    })
  )
