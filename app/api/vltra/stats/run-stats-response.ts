import { Cause, Exit } from 'effect'
import type { Effect } from 'effect'
import { runVltraExit } from '@/lib/runtime/vltra-runtime'
import type { VltraServices } from '@/lib/runtime/vltra-runtime'

const json = (body: Readonly<Record<string, string>>, status: number) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/**
 * Runs a Stats route's response until the browser goes away (`request.signal`): a read it no
 * longer waits for (an aborted refresh, a closed tab) stops instead of keeping OpenCode busy.
 * Identical reads still running for another browser go on (`shareQueries` in `stats.ts`).
 */
export const runStatsResponse = async (
  request: Request,
  response: Effect.Effect<Response, never, VltraServices>
): Promise<Response> => {
  const exit = await runVltraExit(response, { signal: request.signal })

  if (Exit.isSuccess(exit)) return exit.value

  // Nobody reads it: the status only shows in logs (nginx's "client closed request").
  if (request.signal.aborted) return new Response(null, { status: 499 })

  console.error('Stats read failed', Cause.pretty(exit.cause))

  return json({ error: 'Stats failed' }, 500)
}
