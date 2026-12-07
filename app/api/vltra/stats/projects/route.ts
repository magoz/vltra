import { Effect } from 'effect'
import { connection } from 'next/server'
import type { NextRequest } from 'next/server'
import { runStatsResponse } from '@/app/api/vltra/stats/run-stats-response'
import { statsResponse } from '@/server/vltra-api/stats'
import { Stats } from '@/lib/data/vltra/stats'
import { PromptsByProject } from '@/lib/data/vltra/types'

/**
 * Prompts per bar by project for the Stats tab's Prompts chart (same range as `/api/vltra/stats`;
 * every project, whatever `?project=`). Its own route, so the rest of the tab never waits for it.
 */
export async function GET(request: NextRequest) {
  await connection()

  return await runStatsResponse(
    request,
    statsResponse(
      request,
      'api.vltra.stats.projects',
      query => Effect.flatMap(Stats, stats => stats.promptsByProject(query)),
      PromptsByProject
    )
  )
}
