import { createServer, request as httpRequest } from 'node:http'
import type { ClientRequest } from 'node:http'
import { gunzipSync, gzipSync } from 'node:zlib'
import { NodeHttpClient, NodeHttpServer } from '@effect/platform-node'
import * as NodeWS from '@effect/platform-node/NodeWS'
import { describe, expect, it } from '@effect/vitest'
import { Context, Deferred, Effect, Layer, Predicate, Queue, Schema, Stream } from 'effect'
import { HttpRouter, HttpServer, HttpServerResponse } from 'effect/http'
import * as Socket from 'effect/socket/Socket'
import { findOpenCode, startOpenCodeServer } from '@/lib/services/opencode/testing/opencode-server'
import { openCodeProxyRoutes } from '@/server/opencode-proxy'

// The proxy between a real client and a fake OpenCode, both real servers on loopback ports.

const encoder = new TextEncoder()

const decoder = new TextDecoder()

/** Serves `routes` on a free loopback port for the scope; returns its origin. */
const listen = <E, R>(routes: Layer.Layer<never, E, R>) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: '127.0.0.1' }))
      )
    )

    const { address } = Context.get(context, HttpServer.HttpServer)

    if (!Predicate.isTagged(address, 'InetAddressV4'))
      return yield* Effect.die('not an IPv4 server')

    return new URL(`http://127.0.0.1:${address.port}`)
  })

type Upstream = {
  /** Lets the event stream send its second event. */
  readonly release: Effect.Effect<boolean>
}

const fakeOpenCode = Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()

  const routes = HttpRouter.addAll([
    HttpRouter.route(
      'GET',
      '/api/event',
      HttpServerResponse.stream(
        Stream.concat(
          Stream.make(encoder.encode('data: 1\n\n')),
          Stream.fromEffect(Effect.as(Deferred.await(gate), encoder.encode('data: 2\n\n')))
        ),
        { contentType: 'text/event-stream' }
      )
    ),
    HttpRouter.route('POST', '/api/upload', request =>
      request.stream.pipe(
        Stream.runFold(
          () => 0,
          (bytes, chunk) => bytes + chunk.length
        ),
        Effect.map(bytes => HttpServerResponse.jsonUnsafe({ bytes })),
        Effect.orDie
      )
    ),
    HttpRouter.route(
      'GET',
      '/auth/connect',
      HttpServerResponse.empty().pipe(
        HttpServerResponse.setCookieUnsafe('oc_session', 'abc', {
          path: '/',
          httpOnly: true,
          sameSite: 'lax',
          maxAge: '10 minutes'
        }),
        HttpServerResponse.setCookieUnsafe('second', 'x', { path: '/api', secure: true })
      )
    ),
    HttpRouter.route('GET', '/new-session', HttpServerResponse.redirect('/session/abc')),
    HttpRouter.route(
      'GET',
      '/assets/app.js',
      HttpServerResponse.uint8Array(gzipSync('console.log(1)'), {
        contentType: 'text/javascript',
        headers: { 'content-encoding': 'gzip' }
      })
    ),
    HttpRouter.route('GET', '/api/headers', request =>
      Effect.succeed(
        HttpServerResponse.jsonUnsafe({
          origin: request.headers['origin'] ?? null,
          cookie: request.headers['cookie'] ?? null,
          query: request.url
        })
      )
    ),
    // Says what it saw, then echoes each frame; `close` closes with 4001.
    HttpRouter.route('GET', '/api/pty/:id/connect', request =>
      Effect.gen(function* () {
        const socket = yield* request.upgrade
        const write = yield* socket.writer
        const { pull } = yield* socket.reader

        const seen = JSON.stringify({
          origin: request.headers['origin'] ?? null,
          cookie: request.headers['cookie'] ?? null,
          query: request.url
        })

        yield* write.write(seen)

        while (true) {
          for (const frame of yield* pull) {
            if (frame === 'close') yield* write.write(new Socket.CloseEvent(4001, 'bye'))
            else yield* write.write(frame)
          }
        }
      }).pipe(Effect.scoped, Effect.ignore, Effect.as(HttpServerResponse.empty()))
    )
  ])

  const origin = yield* listen(routes)
  const upstream: Upstream = { release: Deferred.succeed(gate, undefined) }

  return { origin, upstream }
})

const proxyTo = (target: URL) =>
  listen(
    openCodeProxyRoutes(target, ['/api/*', '/auth/*', '/new-session', '/assets/*']).pipe(
      Layer.provide([NodeHttpClient.layerUndici, NodeWS.layerWebSocketConstructor])
    )
  )

const setup = Effect.gen(function* () {
  const { origin, upstream } = yield* fakeOpenCode
  const proxy = yield* proxyTo(origin)

  return { origin, proxy, upstream }
})

const fetchFrom = (url: URL, init?: RequestInit) => Effect.promise(() => fetch(url, init))

const jsonAs =
  <S extends Schema.Top>(schema: S) =>
  (response: Response) =>
    Effect.flatMap(
      Effect.promise(() => response.json()),
      Schema.decodeUnknownEffect(schema)
    )

// What the fake OpenCode saw of a request.
const Seen = Schema.Struct({
  origin: Schema.NullOr(Schema.String),
  cookie: Schema.NullOr(Schema.String),
  query: Schema.String
})

const decodeSeenFrame = Schema.decodeUnknownEffect(Schema.fromJsonString(Seen))

// OpenCode wraps a location-scoped answer as `{ location, data }`.
const PtyCreated = Schema.Struct({ data: Schema.Struct({ id: Schema.String }) })

const PtyTicket = Schema.Struct({ data: Schema.Struct({ ticket: Schema.String }) })

const binary = findOpenCode()

if (!binary.available) console.warn(`Skipping the proxy against OpenCode: ${binary.reason}`)

describe('OpenCode proxy', () => {
  it.live('streams the event stream as it comes (never waits for the end)', () =>
    Effect.gen(function* () {
      const { proxy, upstream } = yield* setup
      const response = yield* fetchFrom(new URL('/api/event', proxy))
      const body = response.body

      if (body === null) return yield* Effect.die('no body')

      const reader = body.getReader()
      const first = yield* Effect.promise(() => reader.read())

      // The second event waits on this release: a buffering proxy never shows the first one.
      expect(decoder.decode(first.value)).toBe('data: 1\n\n')
      expect(response.headers.get('content-type')).toBe('text/event-stream')

      yield* upstream.release

      const second = yield* Effect.promise(() => reader.read())

      expect(decoder.decode(second.value)).toBe('data: 2\n\n')
    }).pipe(Effect.scoped)
  )

  it.live('passes a 50 MB body through, sized and chunked', () =>
    Effect.gen(function* () {
      const { proxy } = yield* setup
      const size = 50 * 1024 * 1024

      const sized = yield* fetchFrom(new URL('/api/upload', proxy), {
        method: 'POST',
        body: new Uint8Array(size)
      })

      expect(yield* Effect.promise(() => sized.json())).toEqual({ bytes: size })

      const chunk = new Uint8Array(1024 * 1024)
      let sent = 0

      const chunked = new ReadableStream<Uint8Array>({
        pull: controller => {
          if (sent === 50) return controller.close()

          sent += 1
          controller.enqueue(chunk)
        }
      })

      // Node's fetch sends a stream body only half-duplex (not in the DOM's `RequestInit`).
      const init: RequestInit & { readonly duplex: 'half' } = {
        method: 'POST',
        body: chunked,
        duplex: 'half'
      }

      const streamed = yield* fetchFrom(new URL('/api/upload', proxy), init)

      expect(yield* Effect.promise(() => streamed.json())).toEqual({ bytes: size })
    }).pipe(Effect.scoped)
  )

  it.live("keeps OpenCode's cookies as it set them", () =>
    Effect.gen(function* () {
      const { origin, proxy } = yield* setup
      const direct = yield* fetchFrom(new URL('/auth/connect', origin))
      const proxied = yield* fetchFrom(new URL('/auth/connect', proxy))

      expect(proxied.headers.getSetCookie()).toEqual(direct.headers.getSetCookie())
      expect(proxied.headers.getSetCookie()).toEqual([
        'oc_session=abc; Max-Age=600; Path=/; HttpOnly; SameSite=Lax',
        'second=x; Path=/api; Secure'
      ])
    }).pipe(Effect.scoped)
  )

  it.live('passes redirects and compressed bodies through untouched', () =>
    Effect.gen(function* () {
      const { proxy } = yield* setup
      const redirect = yield* fetchFrom(new URL('/new-session', proxy), { redirect: 'manual' })

      expect(redirect.status).toBe(302)
      expect(redirect.headers.get('location')).toBe('/session/abc')

      const asset = yield* Effect.promise(
        () =>
          new Promise<{ encoding: string | undefined; body: Buffer }>((resolve, reject) => {
            // `fetch` decodes; a raw request shows the bytes the proxy sent.
            const request = createRequestRaw(new URL('/assets/app.js', proxy), resolve)

            request.on('error', reject)
          })
      )

      expect(asset.encoding).toBe('gzip')
      expect(gunzipSync(asset.body).toString()).toBe('console.log(1)')
    }).pipe(Effect.scoped)
  )

  it.live("gives Vltra's own requests OpenCode's origin, and no one else's", () =>
    Effect.gen(function* () {
      const { origin, proxy } = yield* setup

      const read = (requestOrigin: string) =>
        fetchFrom(new URL('/api/headers?x=1', proxy), {
          headers: { origin: requestOrigin, cookie: 'oc_session=abc' }
        }).pipe(Effect.flatMap(jsonAs(Seen)))

      expect(yield* read(proxy.origin)).toEqual({
        origin: origin.origin,
        cookie: 'oc_session=abc',
        query: '/api/headers?x=1'
      })
      expect(yield* read('https://evil.example')).toMatchObject({
        origin: 'https://evil.example'
      })
    }).pipe(Effect.scoped)
  )

  it.live('answers 502 while OpenCode is down', () =>
    Effect.gen(function* () {
      // Port 9 (discard) refuses on loopback: nothing listens there.
      const proxy = yield* proxyTo(new URL('http://127.0.0.1:9'))
      const response = yield* fetchFrom(new URL('/api/event', proxy))

      expect(response.status).toBe(502)
      expect(yield* Effect.promise(() => response.text())).toBe('OpenCode is unreachable')
    }).pipe(Effect.scoped)
  )

  it.live('bridges a WebSocket: headers, text and binary frames, close codes', () =>
    Effect.gen(function* () {
      const { origin, proxy } = yield* setup
      const url = new URL('/api/pty/pty_1/connect?ticket=t1', proxy)

      url.protocol = 'ws:'

      const socket = yield* Socket.makeWebSocket(url.href, {
        headers: { origin: proxy.origin, cookie: 'oc_session=abc' }
      })

      const frames = yield* Queue.unbounded<string | Uint8Array>()
      const closed = yield* Deferred.make<Socket.SocketError>()
      const write = yield* socket.writer

      yield* Effect.gen(function* () {
        const { pull } = yield* socket.reader

        while (true) yield* Queue.offerAll(frames, yield* pull)
      }).pipe(
        Effect.scoped,
        Effect.catch(error => Deferred.succeed(closed, error)),
        Effect.forkScoped
      )

      expect(yield* decodeSeenFrame(yield* Queue.take(frames))).toEqual({
        origin: origin.origin,
        cookie: 'oc_session=abc',
        query: '/api/pty/pty_1/connect?ticket=t1'
      })

      yield* write.write('ls\r')
      expect(yield* Queue.take(frames)).toBe('ls\r')

      yield* write.write(new Uint8Array([0, 1, 2]))
      expect(yield* Queue.take(frames)).toEqual(new Uint8Array([0, 1, 2]))

      yield* write.write('close')

      const error = yield* Deferred.await(closed)

      const reason = error.reason

      expect(
        Predicate.isTagged(reason, 'SocketCloseError') ? [reason.code, reason.closeReason] : reason
      ).toEqual([4001, 'bye'])
    }).pipe(Effect.scoped, Effect.provide(NodeWS.layerWebSocketConstructor))
  )

  it.live('answers a WebSocket OpenCode refuses (or cannot take) with an HTTP error', () =>
    Effect.gen(function* () {
      const { proxy } = yield* setup
      // The fake OpenCode upgrades only `/api/pty/:id/connect`: `/api/headers` answers plain JSON.
      const refused = yield* upgradeStatus(new URL('/api/headers', proxy))

      expect(refused).toEqual({ upgraded: false, status: 502 })

      const down = yield* proxyTo(new URL('http://127.0.0.1:9'))

      expect(yield* upgradeStatus(new URL('/api/pty/pty_1/connect', down))).toEqual({
        upgraded: false,
        status: 502
      })

      // A socket OpenCode takes is still upgraded.
      expect(yield* upgradeStatus(new URL('/api/pty/pty_1/connect', proxy))).toEqual({
        upgraded: true,
        status: 101
      })
    }).pipe(Effect.scoped)
  )
})

// A throwaway, isolated `opencode serve` (src/lib/services/opencode/testing/opencode-server.ts).
describe.skipIf(!binary.available)('OpenCode proxy against a real opencode serve', () => {
  it.live('serves the web UI, the event stream and a terminal', () =>
    Effect.gen(function* () {
      const server = yield* startOpenCodeServer(binary.available ? binary.path : 'opencode')
      const target = new URL(server.url)
      const proxy = yield* proxyTo(target)
      const authorization = `Basic ${btoa(`opencode:${server.password}`)}`
      const ui = yield* fetchFrom(new URL('/new-session', proxy), { headers: { authorization } })

      expect(ui.status).toBe(200)
      expect(ui.headers.get('content-type')).toContain('text/html')

      const page = yield* fetchFrom(new URL('/api/event', proxy), { headers: { authorization } })
      const body = page.body

      if (body === null) return yield* Effect.die('no event stream')

      const reader = body.getReader()
      const first = yield* Effect.promise(() => reader.read())

      expect(page.headers.get('content-type')).toContain('text/event-stream')
      expect(decoder.decode(first.value)).toMatch(/^data: /)
      yield* Effect.promise(() => reader.cancel())

      const created = yield* fetchFrom(new URL('/api/pty', proxy), {
        method: 'POST',
        headers: { authorization, 'content-type': 'application/json' },
        body: JSON.stringify({ command: 'sh', cwd: server.workDirectory })
      }).pipe(Effect.flatMap(jsonAs(PtyCreated)))

      const ptyID = created.data.id

      const token = yield* fetchFrom(new URL(`/api/pty/${ptyID}/connect-token`, proxy), {
        method: 'POST',
        headers: { authorization, 'x-opencode-ticket': '1' }
      }).pipe(Effect.flatMap(jsonAs(PtyTicket)))

      // As a browser opens it: the ticket in the query, no authorization header.
      const url = new URL(`/api/pty/${ptyID}/connect?ticket=${token.data.ticket}`, proxy)

      url.protocol = 'ws:'

      const socket = yield* Socket.makeWebSocket(url.href, { headers: { origin: proxy.origin } })
      const write = yield* socket.writer
      const { pull } = yield* socket.reader

      yield* write.write('echo proxied-$((6*7))\n')

      let output = ''

      while (!output.includes('proxied-42')) {
        for (const frame of yield* pull) {
          output += frame instanceof Uint8Array ? decoder.decode(frame) : frame
        }
      }

      expect(output).toContain('proxied-42')
    }).pipe(Effect.scoped, Effect.provide(NodeWS.layerWebSocketConstructor))
  )
})

const createRequestRaw = (
  url: URL,
  resolve: (value: { encoding: string | undefined; body: Buffer }) => void
): ClientRequest =>
  httpRequest(url, { headers: { 'accept-encoding': 'gzip' } }, response => {
    const chunks: Array<Buffer> = []

    response.on('data', (chunk: Buffer) => chunks.push(chunk))
    response.on('end', () =>
      resolve({ encoding: response.headers['content-encoding'], body: Buffer.concat(chunks) })
    )
  }).end()

/** A browser's WebSocket handshake to `url`, raw: upgraded, or the HTTP status it got instead. */
const upgradeStatus = (url: URL) =>
  Effect.promise(
    () =>
      new Promise<{ upgraded: boolean; status: number | undefined }>((resolve, reject) => {
        const handshake = httpRequest(url, {
          headers: {
            connection: 'Upgrade',
            upgrade: 'websocket',
            'sec-websocket-version': '13',
            'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ=='
          }
        })

        handshake.on('upgrade', (response, socket) => {
          socket.destroy()
          resolve({ upgraded: true, status: response.statusCode })
        })
        handshake.on('response', response => {
          response.resume()
          resolve({ upgraded: false, status: response.statusCode })
        })
        handshake.on('error', reject)
        handshake.end()
      })
  )
