import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from '@effect/vitest'
import { ConfigProvider, Context, Effect, Exit, Layer, Predicate, Schema, Scope } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpServer } from 'effect/http'
import { RpcClient, RpcSerialization } from 'effect/rpc'
import { SessionRefused, SessionRpcs } from '@/domain/SessionRpcs'
import { VltraSnapshot } from '@/domain/Vltra'
import { findOpenCode, startOpenCodeServer } from '@/lib/services/opencode/testing/opencode-server'
import type { OpenCodeServer } from '@/lib/services/opencode/testing/opencode-server'
import { VltraServer } from '@/server/server'

// Vltra's Node server (the port's replacement for `next start`) against a throwaway, isolated
// `opencode serve`: every Vltra file in a temporary state home, no usage dashboard, no discovery
// of the live service.

const binary = findOpenCode()

if (!binary.available) console.warn(`Skipping the server against OpenCode: ${binary.reason}`)

const decoder = new TextDecoder()

const decodeSnapshot = Schema.decodeUnknownEffect(VltraSnapshot)

const temporaryHome = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(path.join(tmpdir(), 'vltra-server-it-'))),
  directory => Effect.sync(() => rmSync(directory, { recursive: true, force: true }))
)

const isolated = (server: OpenCodeServer, home: string) =>
  ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: {
        HOME: home,
        XDG_STATE_HOME: path.join(home, 'state'),
        XDG_RUNTIME_DIR: home,
        OPENCODE_URL: server.url,
        OPENCODE_PASSWORD: server.password,
        OPENCODE_SERVICE_FILE: '/nonexistent/vltra-server-it/service.json',
        VLTRA_OPENCODE_WEB_URL: 'https://vltra.test',
        VLTRA_LAUNCHER_ROOTS: server.workDirectory,
        VLTRA_USAGE_URL: 'http://127.0.0.1:9'
      }
    })
  )

const clientPage = '<!doctype html><title>vltra client</title><div id="app"></div>'

/** A client build as `pnpm client:build` writes it: the page, a hashed chunk, `public/`'s files. */
const writeClientBuild = (home: string) => {
  const client = path.join(home, 'client')

  mkdirSync(path.join(client, '_app'), { recursive: true })
  writeFileSync(path.join(client, 'index.html'), clientPage)
  writeFileSync(path.join(client, '_app', 'index-abc123.js'), 'console.log("vltra")')
  writeFileSync(path.join(client, 'sw.js'), '// vltra service worker')
  writeFileSync(path.join(client, 'manifest.webmanifest'), '{"name":"Vltra"}')

  return client
}

/** Starts the server on a free port in `scope`; returns its origin. */
const startServer = (server: OpenCodeServer, home: string, scope: Scope.Scope) =>
  Effect.gen(function* () {
    const context = yield* Layer.buildWithScope(
      VltraServer({
        host: '127.0.0.1',
        port: 0,
        openCode: new URL(server.url),
        build: Effect.succeed('test-build'),
        client: writeClientBuild(home)
      }).pipe(Layer.provide(isolated(server, home))),
      scope
    )

    const { address } = Context.get(context, HttpServer.HttpServer)

    if (!Predicate.isTagged(address, 'InetAddressV4')) return yield* Effect.die('not IPv4')

    return new URL(`http://127.0.0.1:${address.port}`)
  })

/** The RPC protocol over fetch, sending `origin` as a page on Vltra's origin does. */
const rpcProtocol = (url: URL, origin: string) =>
  RpcClient.layerProtocolHttp({ url: url.href }).pipe(
    Layer.provide([
      RpcSerialization.layerJson,
      Layer.effect(
        HttpClient.HttpClient,
        Effect.map(HttpClient.HttpClient, client =>
          HttpClient.mapRequest(client, HttpClientRequest.setHeader('origin', origin))
        )
      ).pipe(Layer.provide(FetchHttpClient.layer))
    ])
  )

const fetchFrom = (url: URL, init?: RequestInit) => Effect.promise(() => fetch(url, init))

/** Reads the rest of a stream; resolves once it ends or fails. */
const drain = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> => {
  const next = await reader.read().catch(() => undefined)

  if (next === undefined || next.done) return

  return drain(reader)
}

const textOf = (response: Response) => Effect.promise(() => response.text())

describe.skipIf(!binary.available)('Vltra server against a real opencode serve', () => {
  it.live('pairs a same-origin browser with a cookie that works through the chat proxy', () =>
    Effect.gen(function* () {
      const openCode = yield* startOpenCodeServer(binary.available ? binary.path : 'opencode')
      const origin = yield* startServer(openCode, yield* temporaryHome, yield* Effect.scope)
      const pair = new URL('/api/vltra/chat/pair', origin)

      const headers = {
        'x-forwarded-host': 'vltra.test',
        origin: 'https://vltra.test',
        'content-type': 'application/json'
      }

      const post = (overrides: Record<string, string>, body = '{}') =>
        fetchFrom(pair, {
          method: 'POST',
          headers: { ...headers, ...overrides },
          body,
          redirect: 'manual'
        })

      const before = yield* fetchFrom(pair)

      expect(before.status).toBe(401)
      expect(before.headers.has('www-authenticate')).toBe(false)
      expect(before.headers.has('set-cookie')).toBe(false)
      expect((yield* post({ origin: 'https://other.test' })).status).toBe(403)
      expect((yield* post({ origin: origin.origin, 'x-forwarded-host': origin.host })).status).toBe(
        403
      )
      expect((yield* post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403)
      expect((yield* post({ 'content-type': 'text/plain' })).status).toBe(415)
      expect((yield* post({}, 'bad json')).status).toBe(400)

      const paired = yield* post({})

      expect(paired.status).toBe(204)
      expect(paired.headers.get('cache-control')).toBe('no-store')
      expect(paired.headers.has('location')).toBe(false)
      expect(yield* textOf(paired)).toBe('')

      const [setCookie] = paired.headers.getSetCookie()

      if (setCookie === undefined) return yield* Effect.die('Missing pairing cookie')

      expect(setCookie.includes('HttpOnly')).toBe(true)
      expect(setCookie.includes('SameSite=Strict')).toBe(true)
      expect(setCookie.includes('Secure')).toBe(true)
      expect(setCookie.startsWith('__Host-vltra-chat=')).toBe(true)
      expect(setCookie.includes(openCode.password)).toBe(false)

      const cookie = setCookie.split(';')[0] ?? ''
      const signedIn = { headers: { ...headers, cookie } }

      expect((yield* fetchFrom(pair, signedIn)).status).toBe(204)

      const info = new URL('/api/info', origin)

      const read = (extra: Record<string, string>) =>
        fetchFrom(info, { headers: { ...signedIn.headers, ...extra } }).pipe(
          Effect.map(r => r.status)
        )

      expect(yield* read({})).toBe(200)
      expect(yield* read({ origin: 'https://other.test' })).toBe(401)
      expect(yield* read({ origin: 'http://vltra.test' })).toBe(401)
      expect(yield* read({ 'sec-fetch-site': 'same-site' })).toBe(403)
      expect(yield* read({ 'x-forwarded-host': 'other.test' })).toBe(401)
      expect(yield* read({ authorization: 'Basic invalid' })).toBe(401)
      expect(yield* read({ cookie: `${cookie}x` })).toBe(401)

      const get = { cookie, 'x-forwarded-host': 'vltra.test' }

      expect((yield* fetchFrom(info, { headers: get })).status).toBe(401)
      expect(
        (yield* fetchFrom(info, { headers: { ...get, 'sec-fetch-site': 'same-origin' } })).status
      ).toBe(200)
      expect(
        (yield* fetchFrom(pair, { headers: { ...get, 'sec-fetch-site': 'same-origin' } })).status
      ).toBe(204)
      expect((yield* fetchFrom(pair)).status).toBe(401)
      yield* openCode.stop
      yield* openCode.start
      expect((yield* fetchFrom(pair, signedIn)).status).toBe(204)
    }).pipe(Effect.scoped)
  )

  it.live('serves the API, the event stream and OpenCode, and stops in time', () =>
    Effect.gen(function* () {
      const openCode = yield* startOpenCodeServer(binary.available ? binary.path : 'opencode')
      const home = yield* temporaryHome
      const scope = yield* Scope.make()
      const origin = yield* startServer(openCode, home, scope)
      const at = (pathname: string) => new URL(pathname, origin)

      const version = yield* fetchFrom(at('/api/vltra/version'))

      expect(yield* textOf(version)).toBe('{"build":"test-build"}')

      const snapshot = yield* fetchFrom(at('/api/vltra')).pipe(
        Effect.flatMap(response => Effect.promise(() => response.json())),
        Effect.flatMap(decodeSnapshot)
      )

      expect(snapshot.projects).toEqual([])

      // The first event says the stream is live; the page loads the snapshot after it.
      const events = yield* fetchFrom(at('/api/vltra/events'))
      const body = events.body

      if (body === null) return yield* Effect.die('no event stream')

      const reader = body.getReader()
      const first = yield* Effect.promise(() => reader.read())

      expect(events.headers.get('content-type')).toBe('text/event-stream')
      expect(decoder.decode(first.value)).toMatch(
        /^event: vltra\.changed\ndata: \{.*"initial":true/
      )

      // The plugin's mutations: same-origin, then JSON only.
      const handled = at('/api/vltra/sessions/ses_none/handled')
      const crossSite = yield* fetchFrom(handled, { method: 'POST', body: '{}' })

      expect([crossSite.status, yield* textOf(crossSite)]).toEqual([
        403,
        '{"error":"Request rejected"}'
      ])

      const notJson = yield* fetchFrom(handled, {
        method: 'POST',
        headers: { origin: origin.origin, 'content-type': 'text/plain' },
        body: '{}'
      })

      expect([notJson.status, yield* textOf(notJson)]).toEqual([415, '{"error":"JSON only"}'])

      const unknownSession = yield* fetchFrom(handled, {
        method: 'POST',
        headers: { origin: origin.origin, 'content-type': 'application/json' },
        body: '{}'
      })

      expect(unknownSession.status).toBe(404)

      // The browser's writes: Effect RPC at /api/rpc, from Vltra's own page only.
      const rpc = yield* RpcClient.make(SessionRpcs).pipe(
        Effect.provide(rpcProtocol(at('/api/rpc'), origin.origin))
      )

      expect(yield* Effect.flip(rpc.MarkHandled({ sessionID: 'ses_none' }))).toEqual(
        new SessionRefused({ message: 'Session not found' })
      )

      const rpcCrossSite = yield* fetchFrom(at('/api/rpc'), {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        body: '{}'
      })

      expect([rpcCrossSite.status, yield* textOf(rpcCrossSite)]).toEqual([
        403,
        '{"error":"Request rejected"}'
      ])

      const stats = yield* fetchFrom(at('/api/vltra/stats?range=7d&tz=UTC'))

      expect(stats.status).toBe(200)

      // Vltra's own 404, never OpenCode's.
      const unknown = yield* fetchFrom(at('/api/vltra/nope'))

      expect([unknown.status, yield* textOf(unknown)]).toEqual([404, '{"error":"Not found"}'])

      // The client: the page for page paths, its hashed files cached for good, `public/`'s files
      // revalidated; never for the API, OpenCode's paths or a missing file.
      const asPage = { headers: { accept: 'text/html' } }

      for (const page of ['/', '/?view=projects&session=ses_1', '/projects', '/some/deep/link']) {
        const response = yield* fetchFrom(at(page), asPage)

        expect([page, response.status, yield* textOf(response)]).toEqual([page, 200, clientPage])
        expect(response.headers.get('cache-control')).toBe('no-cache')
      }

      const chunk = yield* fetchFrom(at('/_app/index-abc123.js'))

      expect([chunk.status, yield* textOf(chunk)]).toEqual([200, 'console.log("vltra")'])
      expect(chunk.headers.get('content-type')).toContain('text/javascript')
      expect(chunk.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')

      for (const missing of ['/_app/index-gone.js', '/_app/gone', '/gone.png']) {
        const response = yield* fetchFrom(at(missing), asPage)

        expect([missing, response.status]).toEqual([missing, 404])
      }

      const worker = yield* fetchFrom(at('/sw.js'))

      expect([worker.status, yield* textOf(worker)]).toEqual([200, '// vltra service worker'])
      expect(worker.headers.get('cache-control')).toBe('no-cache')

      const manifest = yield* fetchFrom(at('/manifest.webmanifest'))

      expect(manifest.headers.get('content-type')).toBe('application/manifest+json')
      expect(yield* textOf(manifest)).toBe('{"name":"Vltra"}')

      const apiAsPage = yield* fetchFrom(at('/api/vltra/nope'), asPage)

      expect([apiAsPage.status, yield* textOf(apiAsPage)]).toEqual([404, '{"error":"Not found"}'])

      // Missing assets never fall back to the client's page.
      const openCodeAsset = yield* fetchFrom(at('/assets/nope.js'), asPage)

      expect(yield* textOf(openCodeAsset)).not.toBe(clientPage)

      const ui = yield* fetchFrom(at('/server/local/session/ses_1'), asPage)

      expect(ui.url).toBe(at('/?session=ses_1').href)
      expect(yield* textOf(ui)).toBe(clientPage)

      // Shutdown with the event stream still open: the stream ends and the server stops well
      // within the 3 s deadline.
      const started = Date.now()

      yield* Scope.close(scope, Exit.void)

      const elapsed = Date.now() - started

      // Ended cleanly or cut: either way the browser sees it go and reconnects to the next server.
      const drained = yield* Effect.promise(() => drain(reader)).pipe(
        Effect.timeoutOption('1 second')
      )

      expect(elapsed).toBeLessThan(3000)
      expect(drained._tag).toBe('Some')
    }).pipe(Effect.scoped)
  )
})
