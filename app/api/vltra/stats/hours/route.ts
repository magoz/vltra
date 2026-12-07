import { Effect } from 'effect'
import { connection } from 'next/server'
import type { NextRequest } from 'next/server'
import { runStatsResponse } from '@/app/api/vltra/stats/run-stats-response'
import { statsResponse } from '@/server/vltra-api/stats'
import { Stats } from '@/lib/data/vltra/stats'
import { StatsHours } from '@/lib/data/vltra/types'

/**
 * Prompts per hour for the Stats tab's time-of-day charts (same query as `/api/vltra/stats`), or
 * `TooLong` past 31 days. Its own route, so the rest of the tab never waits for it.
 */
export async function GET(request: NextRequest) {
  await connection()

  return await runStatsResponse(
    request,
    statsResponse(
      request,
      'api.vltra.stats.hours',
      query => Effect.flatMap(Stats, stats => stats.hours(query)),
      StatsHours
    )
  )
}
