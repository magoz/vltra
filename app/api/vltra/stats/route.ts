import { Effect } from 'effect'
import { connection } from 'next/server'
import type { NextRequest } from 'next/server'
import { runStatsResponse } from '@/app/api/vltra/stats/run-stats-response'
import { statsResponse } from '@/server/vltra-api/stats'
import { Stats } from '@/lib/data/vltra/stats'
import { StatsReport } from '@/lib/data/vltra/types'

/**
 * The Stats tab's numbers: OpenCode's stats for `?range=` (`24h`, `7d`, `30d`, `90d`, `all`) or
 * `?from=&to=` (days), in `?tz=` (the browser's zone), optionally for one OpenCode `?project=`.
 */
export async function GET(request: NextRequest) {
  await connection()

  return await runStatsResponse(
    request,
    statsResponse(
      request,
      'api.vltra.stats',
      query => Effect.flatMap(Stats, stats => stats.report(query)),
      StatsReport
    )
  )
}
