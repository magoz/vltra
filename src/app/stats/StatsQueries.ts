import { MergedPulls, PromptsByProject, StatsHours, StatsReport } from '#domain/Vltra'
import { Effect, Schema } from 'effect'
import { Query } from 'effect/ui'
import { StatsReadFailed, StatsReads } from './services/StatsReads.ts'

// The Stats tab's reads (the Next app's `use-stats.ts`), each by its query (`statsQuery`). Recent
// buckets keep changing while agents work and settled ones are cached on the server, but every read
// still costs OpenCode the current bucket or two: every five minutes while the page shows, and
// when it shows again (stale at once). New args keep the last answer meanwhile (`waiting`), and a
// failed refresh keeps it too (`AsyncResult.value`).

const statsQuery = { query: Schema.String }

/** OpenCode's numbers for the range, per bucket and summed (`GET /api/vltra/stats`). */
export class GetStatsReport extends Query.Service<GetStatsReport>()('stats/GetStatsReport', {
  args: statsQuery,
  success: StatsReport,
  error: StatsReadFailed,
  staleTime: 0,
  refetchInterval: '5 minutes'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* StatsReads

      return ({ query }) => reads.report(query)
    })
  )
}

/** Prompts per hour, up to 31 days (`GET /api/vltra/stats/hours`), read apart from the report. */
export class GetStatsHours extends Query.Service<GetStatsHours>()('stats/GetStatsHours', {
  args: statsQuery,
  success: StatsHours,
  error: StatsReadFailed,
  staleTime: 0,
  refetchInterval: '5 minutes'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* StatsReads

      return ({ query }) => reads.hours(query)
    })
  )
}

/** Prompts per bar by project (`GET /api/vltra/stats/projects`), unfiltered only. */
export class GetStatsProjects extends Query.Service<GetStatsProjects>()('stats/GetStatsProjects', {
  args: statsQuery,
  success: PromptsByProject,
  error: StatsReadFailed,
  staleTime: 0,
  refetchInterval: '5 minutes'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* StatsReads

      return ({ query }) => reads.projects(query)
    })
  )
}

/** Your merged pull requests (`GET /api/vltra/stats/github`), every project. */
export class GetStatsGitHub extends Query.Service<GetStatsGitHub>()('stats/GetStatsGitHub', {
  args: statsQuery,
  success: MergedPulls,
  error: StatsReadFailed,
  staleTime: 0,
  refetchInterval: '5 minutes'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const reads = yield* StatsReads

      return ({ query }) => reads.github(query)
    })
  )
}
