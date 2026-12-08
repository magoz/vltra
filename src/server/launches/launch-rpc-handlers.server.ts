import { Effect } from 'effect'
import { LaunchRefused, LaunchRpcs } from '@/domain/LaunchRpcs'
import { newSession, suggestBranch } from '@/lib/data/vltra/launcher'
import { Launches } from '@/lib/data/vltra/launches'
import { rpcCall } from '@/server/rpc/rpc-call'

const refused = (message: string) => new LaunchRefused({ message })

/**
 * `LaunchRpcs` on the server: the Effects the Next app's `app/dismiss-launch-action.ts`,
 * `launch-action.ts`, `new-session-action.ts` and `suggest-branch-action.ts` run, over the
 * runtime's launch registry, OpenCode and the model.
 */
export const LaunchRpcHandlers = LaunchRpcs.toLayer({
  DismissLaunch: ({ id }) =>
    rpcCall(
      'rpc.launches.dismiss',
      Effect.flatMap(Launches, launches => launches.dismiss(id)),
      refused
    ),
  Launch: input =>
    rpcCall(
      'rpc.launches.launch',
      Effect.flatMap(Launches, launches =>
        Effect.map(launches.start(input), launch => ({ launchID: launch.id }))
      ),
      refused
    ),
  NewSession: input => rpcCall('rpc.launches.new-session', newSession(input), refused),
  SuggestBranch: input => rpcCall('rpc.launches.suggest-branch', suggestBranch(input), refused)
})
