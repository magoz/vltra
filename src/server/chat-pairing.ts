import { Effect, Layer, Redacted } from 'effect'
import { Cookies, HttpClient, HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { EmptyRequest } from '@/domain/Vltra'
import { openCodeWebUrl } from '@/lib/data/vltra/store'
import { OpenCode } from '@/lib/services/opencode/service'
import { isSameOrigin } from '@/server/http/same-origin'

const path = '/api/vltra/chat/pair'

const headers = { 'cache-control': 'no-store' }

const empty = (status: number) => HttpServerResponse.empty({ status, headers })

/**
 * A separate HTTP response (not RPC) lets OpenCode set its HttpOnly cookie without exposing a
 * credential to JS. Only the server sees the code and redirect; never log either on failure.
 */
export const chatPairingRoutes = (target: URL) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const web = yield* openCodeWebUrl.pipe(Effect.orDie)
      const router = yield* HttpRouter.HttpRouter
      const openCode = yield* OpenCode
      const http = yield* HttpClient.HttpClient

      // Check the browser's cookie alone. No Basic challenge, server credentials or info body.
      yield* router.add('GET', path, request =>
        Effect.gen(function* () {
          const response = yield* http.get(new URL('/api/info', target), {
            headers: { cookie: request.headers['cookie'] ?? '' }
          })

          yield* response.arrayBuffer

          if (response.status === 401) return empty(401)

          return empty(response.status === 200 ? 204 : 502)
        }).pipe(
          Effect.timeout('5 seconds'),
          Effect.orElseSucceed(() => empty(502))
        )
      )

      yield* router.add('POST', path, request =>
        Effect.gen(function* () {
          if (
            request.headers['origin'] !== web.origin ||
            !isSameOrigin({ get: name => request.headers[name] ?? null })
          )
            return empty(403)

          if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
            return empty(415)
          }

          if (!(yield* Effect.isSuccess(HttpServerRequest.schemaBodyJson(EmptyRequest))))
            return empty(400)

          const connection = yield* openCode.connect

          // Never send a code from a different discovered service to the proxy target.
          if (new URL(connection.url).origin !== target.origin) return empty(502)

          const code = yield* connection.pairingCode
          const url = new URL(`/auth/connect/${encodeURIComponent(Redacted.value(code))}`, target)
          // Undici does not follow the redirect. Asking for HTML gets the browser cookie, not JSON.
          const response = yield* http.get(url, { headers: { accept: 'text/html' } })

          yield* response.arrayBuffer

          if (response.status !== 302 || Cookies.isEmpty(response.cookies)) return empty(502)

          return HttpServerResponse.empty({ headers, cookies: response.cookies })
        }).pipe(
          Effect.timeout('10 seconds'),
          Effect.orElseSucceed(() => empty(502))
        )
      )
    })
  )
