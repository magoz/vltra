import {
  Cache,
  Clock,
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Schema
} from 'effect'
import { StatsRangeError } from '@/lib/data/vltra/errors'
import { calendarDayParts, StatsPeriod } from '@/lib/data/vltra/stats-period'
import { projectSeriesLimit } from '@/lib/data/vltra/stats-view'
import type { StatsPreset } from '@/lib/data/vltra/stats-period'
import { VltraStore } from '@/lib/data/vltra/store'
import { HoursRead, HoursTooLong } from '@/lib/data/vltra/types'
import type {
  ModelUsage,
  PromptsByProject,
  SessionStats,
  StatsActivity,
  StatsBucket,
  StatsHours,
  StatsPrevious,
  StatsReport,
  StatsTotals,
  StatsUnit,
  TokenCounts,
  ToolTotals,
  ToolUsage,
  VltraSnapshot
} from '@/lib/data/vltra/types'
import type { OpenCodeRequestError, OpenCodeUnavailableError } from '@/lib/services/opencode/errors'
import { OpenCode } from '@/lib/services/opencode/service'
import type {
  OpenCodeConnection,
  RejectableError,
  StatsInput
} from '@/lib/services/opencode/service'

// The Stats tab's data (`GET /api/vltra/stats`, `.../hours`, `.../projects`): OpenCode's own stats
// per bucket, with no state of Vltra's. `session.stats` scans every message in its range and
// stalls OpenCode meanwhile, so nothing reads a whole range: totals are the buckets summed, and
// buckets that ended a while ago are cached in the runtime, so a refresh reads only the last one
// or two.

/** An IANA time zone (`Europe/Madrid`): the browser's, which days and hours follow. */
export const TimeZoneName = Schema.String.check(
  Schema.makeFilter(
    value => Option.isSome(DateTime.zoneMakeNamed(value)) || 'Expected an IANA time zone'
  )
)

const Id = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200))

/** The query besides the period (`stats-period.ts`): the time zone and an OpenCode project. */
export const StatsQueryParams = Schema.Struct({
  timezone: TimeZoneName,
  project: Schema.optional(Id)
})

export type StatsQuery = {
  readonly period: StatsPeriod
  readonly timezone: string
  /** OpenCode's project id (`global` for sessions outside any repository); all when absent. */
  readonly project: string | undefined
}

/** `[from, to)` in epoch ms; `from` is absent for all time (OpenCode's first message). */
export type StatsWindow = { readonly from: number | undefined; readonly to: number }

const hour = 60 * 60 * 1000

const presetDays: Readonly<Record<Exclude<StatsPreset, '24h' | 'all'>, number>> = {
  '7d': 7,
  '30d': 30,
  '90d': 90
}

const zoned = (millis: number, zone: DateTime.TimeZone) =>
  DateTime.makeZonedUnsafe(millis, { timeZone: zone })

/** The start of a calendar day in `zone` (`calendarDayParts` checked it is a real day). */
const dayStart = (day: string, zone: DateTime.TimeZone): Option.Option<DateTime.Zoned> =>
  Option.flatMap(calendarDayParts(day), parts =>
    DateTime.makeZoned(parts, { timeZone: zone, adjustForTimeZone: true })
  )

/**
 * The window a period covers at `now`: `24h` the last 24 hours; `7d` / `30d` / `90d` today and the
 * days before it, from midnight; days from the first's midnight to the end of the last (or now).
 * None for days that are not real.
 */
export const periodWindow = (
  period: StatsPeriod,
  now: number,
  zone: DateTime.TimeZone
): Option.Option<StatsWindow> =>
  StatsPeriod.$match(period, {
    Preset: ({ preset }) => {
      switch (preset) {
        case '24h':
          return Option.some({ from: now - 24 * hour, to: now })
        case 'all':
          return Option.some({ from: undefined, to: now })
        default: {
          const today = DateTime.startOf(zoned(now, zone), 'day')
          const first = DateTime.subtract(today, { days: presetDays[preset] - 1 })

          return Option.some({ from: DateTime.toEpochMillis(first), to: now })
        }
      }
    },
    Days: ({ from, to }) =>
      Option.map(Option.all([dayStart(from, zone), dayStart(to, zone)]), ([first, last]) => ({
        from: DateTime.toEpochMillis(first),
        to: Math.min(now, DateTime.toEpochMillis(DateTime.add(last, { days: 1 })))
      }))
  })

/** The calendar days `from` through `to`, both included (both real days, in order). */
const dayCount = (from: string, to: string): Option.Option<number> =>
  Option.map(Option.all([calendarDayParts(from), calendarDayParts(to)]), ([first, last]) => {
    const utc = (parts: typeof first) => Date.UTC(parts.year, parts.month - 1, parts.day)

    return Math.round((utc(last) - utc(first)) / (24 * hour)) + 1
  })

/**
 * The whole period just before a window, for the tiles' change: for `24h` the 24 hours before its
 * start's hour, for days the same number of whole days before its first (so the 7d preset's 7
 * days before today's week, though today is not over). It ends at an hour or a midnight that moves
 * only once an hour or a day, so its buckets settle and are read once. None for all time.
 */
export const previousWindow = (
  period: StatsPeriod,
  window: StatsWindow,
  zone: DateTime.TimeZone
): Option.Option<{ readonly from: number; readonly to: number }> => {
  const { from } = window

  if (from === undefined) return Option.none()

  const daysBefore = (days: number) => ({
    from: DateTime.toEpochMillis(DateTime.subtract(zoned(from, zone), { days })),
    to: from
  })

  return StatsPeriod.$match(period, {
    Preset: ({ preset }) => {
      if (preset === 'all') return Option.none()

      if (preset !== '24h') return Option.some(daysBefore(presetDays[preset]))

      const end = DateTime.toEpochMillis(DateTime.startOf(zoned(from, zone), 'hour'))

      return Option.some({ from: end - 24 * hour, to: end })
    },
    Days: days => Option.map(dayCount(days.from, days.to), daysBefore)
  })
}

/** Hours up to two days, days up to 92 (a DST hour of slack), then weeks. */
export const statsUnit = (from: number, to: number): StatsUnit =>
  to - from <= 48 * hour ? 'hour' : to - from <= (92 * 24 + 1) * hour ? 'day' : 'week'

const unitStep: Readonly<Record<StatsUnit, Partial<DateTime.DateTime.PartsForMath>>> = {
  hour: { hours: 1 },
  day: { days: 1 },
  week: { weeks: 1 }
}

export type BucketEdges = { readonly start: number; readonly end: number }

/**
 * `[from, to)` cut at every `unit` boundary in `zone` (weeks start on Monday); the first and last
 * buckets are clipped to the window. None for an empty window.
 */
export const statsBuckets = (
  from: number,
  to: number,
  unit: StatsUnit,
  zone: DateTime.TimeZone
): ReadonlyArray<BucketEdges> => {
  const buckets: Array<BucketEdges> = []

  if (from >= to) return buckets

  let edge = DateTime.startOf(zoned(from, zone), unit, { weekStartsOn: 1 })

  while (DateTime.toEpochMillis(edge) < to) {
    const next = DateTime.add(edge, unitStep[unit])

    buckets.push({
      start: Math.max(from, DateTime.toEpochMillis(edge)),
      end: Math.min(to, DateTime.toEpochMillis(next))
    })
    edge = next
  }

  return buckets
}

const noTokens: TokenCounts = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }

const noTools: ToolTotals = { calls: 0, succeeded: 0, failed: 0, unfinished: 0 }

/** No activity in `[from, to)`. */
export const noActivity = (from: number, to: number): SessionStats => ({
  from,
  to,
  prompts: 0,
  steps: 0,
  tokens: noTokens,
  toolTotals: noTools,
  tools: [],
  models: []
})

const addTokens = (left: TokenCounts, right: TokenCounts): TokenCounts => ({
  input: left.input + right.input,
  output: left.output + right.output,
  reasoning: left.reasoning + right.reasoning,
  cacheRead: left.cacheRead + right.cacheRead,
  cacheWrite: left.cacheWrite + right.cacheWrite
})

const addTools = (left: ToolTotals, right: ToolTotals): ToolTotals => ({
  calls: left.calls + right.calls,
  succeeded: left.succeeded + right.succeeded,
  failed: left.failed + right.failed,
  unfinished: left.unfinished + right.unfinished
})

/** Buckets' stats added up: every count, tools by name (most calls first), models by model. */
export const sumStats = (parts: ReadonlyArray<SessionStats>): Omit<SessionStats, 'from' | 'to'> => {
  const tools = new Map<string, ToolUsage>()
  const models = new Map<string, ModelUsage>()

  for (const part of parts) {
    for (const tool of part.tools) {
      const sum = tools.get(tool.name)

      tools.set(tool.name, sum === undefined ? tool : { name: tool.name, ...addTools(sum, tool) })
    }

    for (const entry of part.models) {
      const sum = models.get(entry.model)

      models.set(
        entry.model,
        sum === undefined
          ? entry
          : {
              model: entry.model,
              steps: sum.steps + entry.steps,
              tokens: addTokens(sum.tokens, entry.tokens)
            }
      )
    }
  }

  return {
    prompts: parts.reduce((sum, part) => sum + part.prompts, 0),
    steps: parts.reduce((sum, part) => sum + part.steps, 0),
    tokens: parts.reduce((sum, part) => addTokens(sum, part.tokens), noTokens),
    toolTotals: parts.reduce((sum, part) => addTools(sum, part.toolTotals), noTools),
    tools: Array.from(tools.values()).toSorted(
      (left, right) => right.calls - left.calls || left.name.localeCompare(right.name)
    ),
    models: Array.from(models.values()).toSorted(
      (left, right) => right.steps - left.steps || left.model.localeCompare(right.model)
    )
  }
}

/**
 * Days with any step and the longest run of consecutive ones, from a report's buckets in
 * `timeZone`: hours folded into their days, days as they are; weeks for ranges by the week (their
 * days are not read apart).
 */
export const statsActivity = (
  buckets: ReadonlyArray<Pick<StatsBucket, 'start' | 'steps'>>,
  unit: StatsUnit,
  timeZone: string
): StatsActivity => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone })
  const periods: Array<{ readonly key: string; active: boolean }> = []

  for (const bucket of buckets) {
    const key = unit === 'hour' ? day.format(bucket.start) : String(bucket.start)
    const last = periods.at(-1)

    if (last !== undefined && last.key === key) last.active ||= bucket.steps > 0
    else periods.push({ key, active: bucket.steps > 0 })
  }

  let active = 0
  let run = 0
  let streak = 0

  for (const period of periods) {
    run = period.active ? run + 1 : 0
    active += period.active ? 1 : 0
    streak = Math.max(streak, run)
  }

  return { unit: unit === 'week' ? 'week' : 'day', active, streak }
}

const emptyTotals = (unit: StatsUnit): StatsTotals => ({
  ...sumStats([]),
  activity: { unit: unit === 'week' ? 'week' : 'day', active: 0, streak: 0 }
})

const toBucket = (edges: BucketEdges, stats: SessionStats): StatsBucket => ({
  start: edges.start,
  end: edges.end,
  prompts: stats.prompts,
  steps: stats.steps,
  tokens: stats.tokens,
  tools: stats.toolTotals,
  models: stats.models
})

/**
 * Root sessions active in `[from, to)` per OpenCode project (created before its end, active at or
 * after its start), most first (then the latest activity): Vltra's own session list ranks the
 * projects for the Prompts chart instead of one `session.stats` call per project. Sessions are
 * an approximation of prompts, and only the sessions Vltra lists count.
 */
export const projectsByActivity = (
  snapshot: VltraSnapshot,
  from: number,
  to: number
): ReadonlyArray<string> => {
  const ranked = new Map<string, { sessions: number; latest: number }>()

  for (const project of snapshot.projects) {
    for (const worktree of project.worktrees) {
      for (const row of worktree.rows) {
        if (row.created >= to || row.activeAt < from) continue

        const entry = ranked.get(row.projectID) ?? { sessions: 0, latest: 0 }

        ranked.set(row.projectID, {
          sessions: entry.sessions + 1,
          latest: Math.max(entry.latest, row.activeAt)
        })
      }
    }
  }

  return Array.from(ranked)
    .toSorted(
      ([leftID, left], [rightID, right]) =>
        right.sessions - left.sessions ||
        right.latest - left.latest ||
        leftID.localeCompare(rightID)
    )
    .map(([projectID]) => projectID)
}

/**
 * A bucket that ended this long ago is settled: a step's tokens land when it ends, so a bucket
 * still changes while a step that started in it runs.
 */
export const settledAfter = 10 * 60 * 1000

/** How much a bucket read asks OpenCode about tools: `detail` costs about twice `none`. */
type ToolLevel = StatsInput['tools']

class BucketKey extends Data.Class<{
  readonly start: number
  readonly end: number
  readonly project: string | undefined
  readonly tools: ToolLevel
}> {}

/** The connection a report reads its buckets through (one per report). */
class StatsSource extends Context.Service<StatsSource, OpenCodeConnection>()(
  '@vltra/StatsSource'
) {}

const readBucket = (connection: OpenCodeConnection, key: BucketKey, timezone: string) =>
  connection.stats({
    from: key.start,
    to: key.end,
    projectID: key.project,
    timezone,
    tools: key.tools
  })

export type StatsError = RejectableError | OpenCodeUnavailableError | OpenCodeRequestError

export type StatsOperations = {
  readonly report: (query: StatsQuery) => Effect.Effect<StatsReport, StatsError | StatsRangeError>
  /** Prompts per hour for the time-of-day charts; `TooLong` past `hoursLimit` or for all time. */
  readonly hours: (query: StatsQuery) => Effect.Effect<StatsHours, StatsError | StatsRangeError>
  /** Prompts per bar, of all projects and the top three; the query's project is ignored. */
  readonly promptsByProject: (
    query: StatsQuery
  ) => Effect.Effect<PromptsByProject, StatsError | StatsRangeError>
  /**
   * OpenCode's first message (all projects', or one's), where all time starts; none for a project
   * without messages. Read once per process: it never changes.
   */
  readonly firstMessage: (
    project: string | undefined
  ) => Effect.Effect<Option.Option<number>, StatsError>
}

export class Stats extends Context.Service<Stats, StatsOperations>()('@vltra/Stats') {}

/**
 * Settled buckets kept: 31 days of hours (745) twice (prompts alone and in detail), a year of
 * days and a few years of weeks for a dozen projects, with room to spare. Entries are small (a
 * few dozen numbers, a tool and model list).
 */
export const bucketCapacity = 20_000

/** Settled buckets never change; a week keeps a returning range's buckets without a re-read. */
const settledFor = Duration.days(7)

/** Bucket reads in flight per report. */
const bucketConcurrency = 4

/**
 * The longest range read hour by hour (31 days and a DST hour: 745 small calls, a few tenths of a
 * second of OpenCode's time per day of range the first time; settled hours are cached).
 */
export const hoursLimit = (31 * 24 + 1) * hour

const tooLong: StatsHours = HoursTooLong.make({})

/** How long an answer is shared with the same query (another device, a quick reload). */
export const sharedFor = Duration.seconds(30)

class QueryKey extends Data.Class<{
  readonly period: StatsPeriod
  readonly timezone: string
  readonly project: string | undefined
}> {}

/**
 * `compute` with identical queries shared: one computation answers every request that asks while
 * it runs (and for `sharedFor` after). It runs in its own fiber, so a request that goes away (the
 * browser aborted) leaves it running for the others; it stops once nobody waits.
 */
export const shareQueries = <A, E>(compute: (query: StatsQuery) => Effect.Effect<A, E>) =>
  Effect.map(
    Cache.makeWith(
      (key: QueryKey) =>
        compute({ period: key.period, timezone: key.timezone, project: key.project }),
      { capacity: 64, timeToLive: exit => (Exit.isSuccess(exit) ? sharedFor : 0) }
    ),
    cache => (query: StatsQuery) => {
      const key = new QueryKey(query)

      // Joined just as the last other waiter left, the computation was stopped: start it again.
      return Cache.get(cache, key).pipe(
        Effect.exit,
        Effect.flatMap(exit => (Exit.hasInterrupts(exit) ? Cache.get(cache, key) : exit))
      )
    }
  )

class FirstMessageKey extends Data.Class<{ readonly project: string | undefined }> {}

export const StatsLive = Layer.effect(
  Stats,
  Effect.gen(function* () {
    const opencode = yield* OpenCode
    const store = yield* VltraStore

    // Settled buckets never change; failures are not kept. A bucket's numbers do not depend on
    // the time zone (only its edges do), so the key leaves it out.
    const settled = yield* Cache.makeWith(
      (key: BucketKey) =>
        Effect.flatMap(StatsSource, connection => readBucket(connection, key, 'UTC')),
      {
        capacity: bucketCapacity,
        timeToLive: exit => (Exit.isSuccess(exit) ? settledFor : 0),
        requireServicesAt: 'lookup'
      }
    )

    // One all-time call without tools, the first time only. A project without messages is asked
    // again next time (it may have some by then).
    const firstMessages = yield* Cache.makeWith(
      (key: FirstMessageKey) =>
        Effect.flatMap(opencode.connect, connection =>
          Clock.currentTimeMillis.pipe(
            Effect.flatMap(now =>
              connection.stats({
                from: undefined,
                to: now,
                projectID: key.project,
                timezone: 'UTC',
                tools: 'none'
              })
            ),
            Effect.map(stats => Option.some(stats.from)),
            // An all-time range without messages is empty, which OpenCode refuses.
            Effect.catchTag('OpenCodeRejectedError', () => Effect.succeed(Option.none<number>()))
          )
        ),
      {
        capacity: 1000,
        timeToLive: exit =>
          Exit.isSuccess(exit) && Option.isSome(exit.value) ? Duration.infinity : 0
      }
    )

    const firstMessage = (project: string | undefined) =>
      Cache.get(firstMessages, new FirstMessageKey({ project }))

    /** The query's zone and window at `now`, or a range error. */
    const resolve = (query: StatsQuery, now: number) => {
      const zone = DateTime.zoneMakeNamed(query.timezone)
      const window = Option.flatMap(zone, value => periodWindow(query.period, now, value))

      return Option.isSome(zone) && Option.isSome(window)
        ? Effect.succeed({ zone: zone.value, window: window.value })
        : Effect.fail(new StatsRangeError({ timezone: query.timezone }))
    }

    /** Where the window starts: all time at the first message; none when there is nothing. */
    const windowStart = (window: StatsWindow, project: string | undefined) =>
      window.from === undefined
        ? Effect.map(
            firstMessage(project),
            Option.map(first => Math.min(first, window.to))
          )
        : Effect.succeed(Option.some(window.from))

    /** Each bucket's stats: settled ones through the cache, the rest from OpenCode. */
    const readBuckets = (
      connection: OpenCodeConnection,
      edges: ReadonlyArray<BucketEdges>,
      read: { readonly project: string | undefined; readonly tools: ToolLevel },
      timezone: string,
      now: number
    ) =>
      Effect.forEach(
        edges,
        bucket => {
          const key = new BucketKey({ start: bucket.start, end: bucket.end, ...read })

          return bucket.end <= now - settledAfter
            ? Cache.get(settled, key)
            : readBucket(connection, key, timezone)
        },
        { concurrency: bucketConcurrency }
      ).pipe(Effect.provideService(StatsSource, connection))

    const emptyReport = (at: number, timezone: string): StatsReport => ({
      from: at,
      to: at,
      unit: 'day',
      timezone,
      totals: emptyTotals('day'),
      buckets: []
    })

    // Buckets in detail (per-tool counts for the tools table), and the period before's, in one
    // pass so OpenCode sees at most `bucketConcurrency` reads at once.
    const report = (query: StatsQuery) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const { zone, window } = yield* resolve(query, now)
        const { to } = window
        const start = yield* windowStart(window, query.project)

        if (Option.isNone(start) || start.value >= to) {
          return emptyReport(
            Option.getOrElse(start, () => to),
            query.timezone
          )
        }

        const from = start.value
        const unit = statsUnit(from, to)
        const edges = statsBuckets(from, to, unit, zone)
        const before = previousWindow(query.period, window, zone)

        const beforeEdges = Option.match(before, {
          onNone: () => [],
          onSome: range => statsBuckets(range.from, range.to, statsUnit(range.from, range.to), zone)
        })

        const read = yield* readBuckets(
          yield* opencode.connect,
          [...edges, ...beforeEdges],
          { project: query.project, tools: 'detail' },
          query.timezone,
          now
        )

        const current = read.slice(0, edges.length)

        const buckets = edges.map((bucket, index) =>
          toBucket(bucket, current[index] ?? noActivity(bucket.start, bucket.end))
        )

        const previous = Option.map(before, (range): StatsPrevious => {
          const sum = sumStats(read.slice(edges.length))

          return { ...range, ...sum }
        })

        const result: StatsReport = {
          from,
          to,
          unit,
          timezone: query.timezone,
          totals: {
            ...sumStats(current),
            activity: statsActivity(buckets, unit, query.timezone)
          },
          previous: Option.getOrUndefined(previous),
          buckets
        }

        return result
      })

    // Prompts alone (no tools), which the report's detail does not share: a 24h report and these
    // may read the same hours twice.
    const hours = (query: StatsQuery) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const { zone, window } = yield* resolve(query, now)
        const { from, to } = window

        if (from === undefined || to - from > hoursLimit) return tooLong

        const edges = statsBuckets(from, to, 'hour', zone)

        const read =
          edges.length === 0
            ? []
            : yield* readBuckets(
                yield* opencode.connect,
                edges,
                { project: query.project, tools: 'none' },
                query.timezone,
                now
              )

        const result: StatsHours = HoursRead.make({
          from,
          to: Math.max(from, to),
          timezone: query.timezone,
          hours: edges.map((bucket, index) => ({
            start: bucket.start,
            prompts: read[index]?.prompts ?? 0
          }))
        })

        return result
      })

    // Projects ranked from Vltra's session list (no OpenCode call), then the top ones' prompts
    // per bar (no tools) and all projects' bars (the unfiltered report's, in detail, so they share
    // the cache), all through the bucket cache.
    const promptsByProject = (query: StatsQuery) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const { zone, window } = yield* resolve(query, now)
        const { to } = window
        const start = yield* windowStart(window, undefined)

        if (Option.isNone(start) || start.value >= to) {
          const nothing: PromptsByProject = {
            from: Option.getOrElse(start, () => to),
            to: Option.getOrElse(start, () => to),
            unit: 'day',
            timezone: query.timezone,
            buckets: [],
            projects: []
          }

          return nothing
        }

        const from = start.value
        const unit = statsUnit(from, to)
        const edges = statsBuckets(from, to, unit, zone)
        const view = yield* store.view
        const top = projectsByActivity(view.snapshot, from, to).slice(0, projectSeriesLimit)
        const connection = yield* opencode.connect

        const all = yield* readBuckets(
          connection,
          edges,
          { project: undefined, tools: 'detail' },
          query.timezone,
          now
        )

        const projects = yield* Effect.forEach(top, projectID =>
          Effect.map(
            readBuckets(
              connection,
              edges,
              { project: projectID, tools: 'none' },
              query.timezone,
              now
            ),
            read => ({ projectID, prompts: read.map(stats => stats.prompts) })
          )
        )

        const result: PromptsByProject = {
          from,
          to,
          unit,
          timezone: query.timezone,
          buckets: edges.map((bucket, index) => ({
            start: bucket.start,
            end: bucket.end,
            prompts: all[index]?.prompts ?? 0
          })),
          projects
        }

        return result
      })

    return {
      report: yield* shareQueries(report),
      hours: yield* shareQueries(hours),
      promptsByProject: yield* shareQueries(promptsByProject),
      firstMessage
    }
  })
)
