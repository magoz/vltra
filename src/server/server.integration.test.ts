import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from '@effect/vitest'
import { ConfigProvider, Context, Effect, Exit, Layer, Predicate, Schema, Scope } from 'effect'
import { HttpServer } from 'effect/http'
import { VltraSnapshot } from '@/lib/data/vltra/types'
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
        VLTRA_LAUNCHER_ROOTS: server.workDirectory,
        VLTRA_USAGE_URL: 'http://127.0.0.1:9'
      }
    })
  )

/** Starts the server on a free port in `scope`; returns its origin. */
const startServer = (server: OpenCodeServer, home: string, scope: Scope.Scope) =>
  Effect.gen(function* () {
    const context = yield* Layer.buildWithScope(
      VltraServer({
        host: '127.0.0.1',
        port: 0,
        openCode: new URL(server.url),
        build: 'test-build'
      }).pipe(Layer.provide(isolated(server, home))),
      scope
    )

    const { address } = Context.get(context, HttpServer.HttpServer)

    if (!Predicate.isTagged(address, 'InetAddressV4')) return yield* Effect.die('not IPv4')

    return new URL(`http://127.0.0.1:${address.port}`)
  })

const fetchFrom = (url: URL, init?: RequestInit) => Effect.promise(() => fetch(url, init))

/** Reads the rest of a stream; resolves once it ends or fails. */
const drain = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> => {
  const next = await reader.read().catch(() => undefined)

  if (next === undefined || next.done) return

  return drain(reader)
}

const textOf = (response: Response) => Effect.promise(() => response.text())

describe.skipIf(!binary.available)('Vltra server against a real opencode serve', () => {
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

      const stats = yield* fetchFrom(at('/api/vltra/stats?range=7d&tz=UTC'))

      expect(stats.status).toBe(200)

      // Vltra's own 404, never OpenCode's.
      const unknown = yield* fetchFrom(at('/api/vltra/nope'))

      expect([unknown.status, yield* textOf(unknown)]).toEqual([404, '{"error":"Not found"}'])

      // OpenCode's web UI, same-origin.
      const authorization = `Basic ${btoa(`opencode:${openCode.password}`)}`
      const ui = yield* fetchFrom(at('/new-session'), { headers: { authorization } })

      expect(ui.status).toBe(200)
      expect(ui.headers.get('content-type')).toContain('text/html')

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
