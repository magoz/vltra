import { Effect, Layer } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { RpcSerialization, RpcServer } from 'effect/rpc'
import { LaunchRpcs } from '@/domain/LaunchRpcs'
import { ProjectRpcs } from '@/domain/ProjectRpcs'
import { PushRpcs } from '@/domain/PushRpcs'
import { SessionRpcs } from '@/domain/SessionRpcs'
import { SettingsRpcs } from '@/domain/SettingsRpcs'
import { isSameOrigin } from '@/server/http/same-origin'
import { LaunchRpcHandlers } from '@/server/launches/launch-rpc-handlers.server'
import { ProjectRpcHandlers } from '@/server/projects/project-rpc-handlers.server'
import { PushRpcHandlers } from '@/server/push/push-rpc-handlers.server'
import { SessionRpcHandlers } from '@/server/sessions/session-rpc-handlers.server'
import { SettingsRpcHandlers } from '@/server/settings/settings-rpc-handlers.server'

/** Every group the browser calls; one per feature (`src/domain/*Rpcs.ts`), each tag in one. */
export const VltraRpcs = SessionRpcs.merge(LaunchRpcs, PushRpcs, SettingsRpcs, ProjectRpcs)

export const rpcPath = '/api/rpc'

const isJson = (request: HttpServerRequest.HttpServerRequest) =>
  request.headers['content-type']?.split(';')[0]?.trim() === 'application/json'

/**
 * `POST /api/rpc`: the browser's writes (Effect RPC over HTTP, JSON, `VltraRpcs`). Vltra has no
 * sign-in (a private network is the boundary), so every call must come from Vltra's own page:
 * same origin (`isSameOrigin`, as the server actions and the plugin's routes), else 403, and JSON,
 * else 415 (a cross-site form cannot send JSON without a preflight this route never answers).
 */
export const rpcRoutes = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter
    const respond = yield* RpcServer.toHttpEffect(VltraRpcs)

    yield* router.add(
      'POST',
      rpcPath,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest

        if (!isSameOrigin({ get: name => request.headers[name] ?? null })) {
          return HttpServerResponse.jsonUnsafe({ error: 'Request rejected' }, { status: 403 })
        }

        if (!isJson(request)) {
          return HttpServerResponse.jsonUnsafe({ error: 'JSON only' }, { status: 415 })
        }

        return yield* respond
      })
    )
  })
).pipe(
  Layer.provide([
    SessionRpcHandlers,
    LaunchRpcHandlers,
    PushRpcHandlers,
    SettingsRpcHandlers,
    ProjectRpcHandlers,
    RpcSerialization.layerJson
  ])
)
