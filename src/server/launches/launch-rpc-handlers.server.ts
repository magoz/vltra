import { Effect } from 'effect'
import { LaunchRefused, LaunchRpcs } from '@/domain/LaunchRpcs'
import { Launches } from '@/lib/data/vltra/launches'
import { rpcCall } from '@/server/rpc/rpc-call'

const refused = (message: string) => new LaunchRefused({ message })

/**
 * `LaunchRpcs` on the server: the Effect the Next app's `app/dismiss-launch-action.ts` runs, over
 * the runtime's launch registry.
 */
export const LaunchRpcHandlers = LaunchRpcs.toLayer({
  DismissLaunch: ({ id }) =>
    rpcCall(
      'rpc.launches.dismiss',
      Effect.flatMap(Launches, launches => launches.dismiss(id)),
      refused
    )
})
