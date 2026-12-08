import { SessionRefused, SessionRpcs } from '@/domain/SessionRpcs'
import { markHandled, markViewed, reopen, snooze, unsnooze } from '@/lib/data/vltra/actions'
import { rpcCall } from '@/server/rpc/rpc-call'

const refused = (message: string) => new SessionRefused({ message })

/**
 * `SessionRpcs` on the server: the Effects the Next app's server actions run
 * (`app/mark-handled-action.ts`, `reopen-action.ts`, `mark-viewed-action.ts`, `snooze-action.ts`),
 * over the runtime's services (the watcher's store, OpenCode, the folders).
 */
export const SessionRpcHandlers = SessionRpcs.toLayer({
  MarkHandled: input => rpcCall('rpc.sessions.mark-handled', markHandled(input), refused),
  Reopen: input => rpcCall('rpc.sessions.reopen', reopen(input), refused),
  MarkViewed: input => rpcCall('rpc.sessions.mark-viewed', markViewed(input), refused),
  Snooze: input => rpcCall('rpc.sessions.snooze', snooze(input), refused),
  Unsnooze: input => rpcCall('rpc.sessions.unsnooze', unsnooze(input), refused)
})
