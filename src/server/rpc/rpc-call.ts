import { Effect } from 'effect'
import { failureMessage } from '@/server/vltra-api/failure'
import type { VltraActionError } from '@/server/vltra-api/failure'

/**
 * Runs an RPC handler's Effect (`patterns/EFFECT_RPCS.md` in o-o, without its sign-in: Vltra has no
 * auth, `/api/rpc` checks the origin, `rpc-routes.ts`): in `span`, an expected failure logged and
 * answered as the RPC's own error with the user-safe words (`failureMessage`, the server actions'
 * own), and a defect logged and answered as a bare `Internal error`, so no cause, stack or message
 * of the server reaches the browser.
 */
export const rpcCall = <A, F, R>(
  span: string,
  effect: Effect.Effect<A, VltraActionError, R>,
  refuse: (message: string) => F
): Effect.Effect<A, F, R> =>
  effect.pipe(
    Effect.tapError(error => Effect.logWarning(`${span} failed`, error._tag, error.message)),
    Effect.mapError(error => refuse(failureMessage(error))),
    Effect.catchDefect(defect =>
      Effect.logError(`${span} died`, defect).pipe(Effect.andThen(Effect.die('Internal error')))
    ),
    Effect.withSpan(span)
  )
