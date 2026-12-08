import { Cause, Context, Effect, Layer, Schema } from 'effect'
import { RpcClient, RpcSerialization } from 'effect/rpc'

/**
 * The server answered a call with a defect (it sends a bare `Internal error`, never its cause), or
 * the answer could not be read. A typed failure, so each feature reads it as its own "could not
 * save" and a page never dies of it (o-o's `RpcDefect`).
 */
export class RpcDefect extends Schema.TaggedError<RpcDefect>()('RpcDefect', {}) {}

/**
 * The app's line to the server's RPCs: one endpoint, `/api/rpc` (`src/server/rpc/rpc-routes.ts`),
 * JSON, one request per `POST`. A platform Layer, provided once by the entry module: each feature's
 * client service builds its group's client over it (`RpcClient.make(SessionRpcs)` needs the
 * `RpcClient.Protocol` it provides) and runs every call through `guard`. o-o's, without its
 * sign-in signal (Vltra has no auth) and keepalive.
 */
export class AppRpcClient extends Context.Service<
  AppRpcClient,
  {
    /** The call, a defect in the answer failing as `RpcDefect`. */
    readonly guard: <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.Effect<A, E | RpcDefect, R>
  }
>()('vltra/AppRpcClient') {
  /** The guard alone, for a test whose services make no RPC. */
  static readonly layerGuard = Layer.succeed(
    AppRpcClient,
    AppRpcClient.of({
      guard: call =>
        call.pipe(
          // oxlint-disable-next-line local/no-catch-cause -- another process's defect, as a failure
          Effect.catchCauseIf(
            cause => Cause.hasDies(cause) && !Cause.hasInterrupts(cause),
            cause =>
              Effect.logWarning('An RPC answered with a defect', cause).pipe(
                Effect.andThen(Effect.fail(new RpcDefect()))
              )
          )
        )
    })
  )

  /** The guard and the RPC protocol over the `HttpClient` the entry module provides. */
  static readonly layer = Layer.merge(
    AppRpcClient.layerGuard,
    RpcClient.layerProtocolHttp({ url: '/api/rpc' }).pipe(Layer.provide(RpcSerialization.layerJson))
  )
}
