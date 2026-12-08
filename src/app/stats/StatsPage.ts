import type { LiveVltra } from '#domain/Board'
import { firstRowCards } from '#domain/StatsCards'
import {
  bucketLabel,
  bucketTitle,
  calendarDay,
  compactNumber,
  durationText,
  percentText,
  rangeText,
  twoDigits,
  wholeNumber
} from '#domain/StatsFormat'
import {
  calendarDayParts,
  StatsPeriod,
  StatsPeriodSchema,
  statsPresets,
  statsQuery
} from '#domain/StatsPeriod'
import type { StatsPreset } from '#domain/StatsPeriod'
import {
  cacheHitRatio,
  changePercent,
  doneByDay,
  doneCount,
  doneOverTime,
  freshTokens,
  hourGrid,
  medianMergeTime,
  mergedByDay,
  mergedByRepo,
  mergeTimes,
  modelShare,
  modelsByTokens,
  outcomesOverTime,
  promptPoints,
  promptProjectKeys,
  promptsByProjectChart,
  repoCount,
  runOutcomes,
  sessionLengths,
  sessionPoints,
  sessionStartPoints,
  sessionsStarted,
  singleSeries,
  statsProjectID,
  stepsPerPrompt,
  subagentCounts,
  tileSeries,
  tokensByModel,
  toolCalls,
  toolFailureRate,
  yearWeeks
} from '#domain/StatsView'
import type { CategoryCount, HourGrid, SeriesChart } from '#domain/StatsView'
import type {
  MergedPulls,
  PromptsByProject,
  StatsHours,
  StatsReport,
  StatsUnit
} from '#domain/Vltra'
import { Layer, Option, Predicate, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Mount, UiSchema } from 'effect/ui'
import type { View } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'
import { Bars, Scatter, seriesColor, ShareTable } from './StatsCharts.ts'
import type { BarsProps, ValueFormat } from './StatsCharts.ts'
import { cardGrid, StatsCard, tileGrid, wide } from './StatsFrames.ts'
import {
  CalendarHeatmap,
  CalendarPlaceholder,
  emptyHeatmaps,
  HeatmapPlaceholder,
  HourHeatmap
} from './StatsHeatmaps.ts'
import { Tile } from './StatsTiles.ts'
import type { TrendLine } from './StatsTiles.ts'
import { NearViewport } from './StatsMounts.ts'
import { GetStatsGitHub, GetStatsHours, GetStatsProjects, GetStatsReport } from './StatsQueries.ts'
import type { StatsReadFailed } from './services/StatsReads.ts'
import { StatsSample } from './StatsSample.ts'
import {
  BarsPlaceholder,
  CardBodyPlaceholder,
  StatsSkeleton,
  statsColumnClass
} from './StatsSkeleton.ts'

// The Stats tab (`?view=stats`; the Next app's `stats-page.tsx`): OpenCode's own numbers for a
// range (default the last 7 days, `?range=` / `?from=&to=`) and project (`?project=`, shared with
// Agents), with no state of Vltra's. Headline tiles, then cards: bars per hour / day / week (done,
// prompts, both by project with the same projects and inks), your merged PRs (every project), the
// year calendar, time of day, more bars, distributions, the scatter and whole-range tables. Done,
// sessions started and outcomes count Vltra's session list as the shell sampled it
// (`StatsSample`), the rest OpenCode's stats. Lazy: the shell draws its skeleton meanwhile.

const presetLabels: Readonly<Record<StatsPreset, string>> = {
  '24h': '24h',
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'All'
}

const day = 24 * 60 * 60 * 1000

const segment =
  'focus-visible:ring-ring/50 h-7 px-2 text-xs outline-none focus-visible:ring-[3px] aria-pressed:bg-foreground aria-pressed:text-background hover:bg-accent aria-pressed:hover:bg-foreground'

const ariaPressed = (pressed: boolean) => (pressed ? 'true' : 'false')

const dayInput =
  'border-input bg-background text-foreground focus-visible:ring-ring/50 h-7 border px-1.5 font-mono text-xs outline-none focus-visible:ring-[3px]'

/** What the year calendar counts. */
const CalendarLayer = Schema.Literals(['sessions', 'merges'])

type CalendarLayer = typeof CalendarLayer.Type

const calendarLayers: ReadonlyArray<{ readonly layer: CalendarLayer; readonly detail: string }> = [
  { layer: 'sessions', detail: 'sessions done per day, whatever the range' },
  { layer: 'merges', detail: 'your PRs merged per day, whatever the range' }
]

const Draft = Schema.Struct({ from: Schema.String, to: Schema.String })

type Draft = typeof Draft.Type

const ReadName = Schema.Literals(['report', 'hours', 'projects', 'github', 'githubDays'])

type ReadName = typeof ReadName.Type

export const StatsPageEvents = UiSchema.TaggedEnum({
  /** A range picked: the shell puts it in the URL (in place). */
  PickedPeriod: { period: StatsPeriodSchema },
  /** A read answered (or failed): the shell samples the live vltra again. */
  Answered: {}
})

const StatsPageMessage = UiSchema.TaggedEnum({
  ClickedPreset: { preset: Schema.Literals(statsPresets) },
  ClickedCustom: {},
  ChangedDay: { field: Schema.Literals(['from', 'to']), value: Schema.String },
  ClickedCalendarLayer: { layer: CalendarLayer },
  NearedCard: { title: Schema.String },
  ChangedRead: { read: ReadName }
})

const StatsPageModel = Schema.Struct({
  /** Custom days were picked (their fields show). */
  custom: Schema.Boolean,
  /** The days as typed, once typed; until then the period's, else the last 7. */
  draft: Schema.NullOr(Draft),
  calendar: CalendarLayer,
  /** Cards past the first row that neared the screen: their charts draw. */
  drawn: Schema.ReadonlySet(Schema.String),
  /** The query each read last answered (or failed) for: another one shows as loading. */
  answered: Schema.ReadonlyMap(ReadName, Schema.String)
})

type StatsPageModel = typeof StatsPageModel.Type

const StatsPageProps = Schema.Struct({
  period: StatsPeriodSchema,
  /** The project filter (a `projectKey`; `other`: the global project), shared with Agents. */
  filter: Schema.NullOr(Schema.String),
  /** The browser's time zone, which the report's days and hours follow. */
  timeZone: Schema.String,
  sample: StatsSample
})

type StatsPageProps = typeof StatsPageProps.Type

/** The OpenCode project the filter asks OpenCode's stats for. */
const reportQuery = (props: StatsPageProps) =>
  statsQuery(
    props.period,
    statsProjectID(props.sample.view, props.filter ?? undefined),
    props.timeZone
  )

/** Every project's: GitHub and the prompts by project know no filter. */
const allQuery = (props: StatsPageProps) => statsQuery(props.period, undefined, props.timeZone)

/** The calendar's own days, from its first Monday to today, for its merges. */
const calendarQuery = (props: StatsPageProps) => {
  const { now } = props.sample
  const first = yearWeeks(new Map(), now, props.timeZone)[0]?.[0]?.date
  const today = calendarDay(now, props.timeZone)

  return first === undefined
    ? undefined
    : statsQuery(StatsPeriod.Days({ from: first, to: today }), undefined, props.timeZone)
}

/** The query each read asks now, or none (not wanted). */
const queryOf = (
  read: ReadName,
  props: StatsPageProps,
  model: StatsPageModel
): string | undefined => {
  switch (read) {
    case 'report':
    case 'hours':
      return reportQuery(props)
    case 'projects':
      // Filtered, the Prompts chart is the one project's (the report's): no split to read.
      return props.filter === null ? allQuery(props) : undefined
    case 'github':
      return allQuery(props)
    case 'githubDays':
      return model.calendar === 'merges' ? calendarQuery(props) : undefined
  }
}

const wanted = (query: string | undefined) => (query === undefined ? undefined : { query })

/** A read as the page shows it: the value (perhaps for another range), loading, or why not. */
type Read<A> = {
  readonly value: A | undefined
  readonly loading: boolean
  readonly error: string | undefined
}

const readOf = <A>(
  result: AsyncResult.AsyncResult<A, StatsReadFailed>,
  answered: string | undefined,
  query: string | undefined
): Read<A> => {
  const value = Option.getOrUndefined(AsyncResult.value(result))
  const fresh = answered !== undefined && answered === query

  return {
    value,
    loading: query !== undefined && !fresh,
    error:
      fresh && AsyncResult.isFailure(result)
        ? Option.getOrUndefined(Option.map(AsyncResult.error(result), error => error.message))
        : undefined
  }
}

type Results = {
  readonly report: AsyncResult.AsyncResult<StatsReport, StatsReadFailed>
  readonly hours: AsyncResult.AsyncResult<StatsHours, StatsReadFailed>
  readonly projects: AsyncResult.AsyncResult<PromptsByProject, StatsReadFailed>
  readonly github: AsyncResult.AsyncResult<MergedPulls, StatsReadFailed>
  readonly githubDays: AsyncResult.AsyncResult<MergedPulls, StatsReadFailed>
}

const resultOf = (
  results: Results,
  read: ReadName
): AsyncResult.AsyncResult<unknown, StatsReadFailed> => {
  switch (read) {
    case 'report':
      return results.report
    case 'hours':
      return results.hours
    case 'projects':
      return results.projects
    case 'github':
      return results.github
    case 'githubDays':
      return results.githubDays
  }
}

/** A read's value for this query only (the Next app's `status === 'ready'`). */
const readyValue = <A>(read: Read<A>) =>
  read.loading || read.error !== undefined ? undefined : read.value

/** Bars over time: a bar per bucket, the chart's series stacked, a legend when more than one. */
const timeBarsProps = (
  chart: SeriesChart,
  unit: StatsUnit,
  timeZone: string,
  format: ValueFormat,
  options: {
    readonly max?: number
    readonly colors?: Readonly<Record<string, string>>
  } = {}
): BarsProps => ({
  rows: chart.rows.map(row => ({
    label: bucketLabel(row.start, unit, timeZone),
    title: bucketTitle(row.start, unit, timeZone),
    values: row.values
  })),
  series: chart.series.map((series, index) => ({
    key: series.key,
    name: series.name,
    color: options.colors?.[series.key] ?? seriesColor(series.key, index)
  })),
  format,
  max: options.max ?? null,
  labelStep: null,
  labelGap: 12,
  noun: null,
  legend: chart.series.length > 1
})

/** A distribution as bars: one per labelled bin (`<1m`, `1–5m`, …), the count on hover. */
const categoryBarsProps = (data: ReadonlyArray<CategoryCount>, noun: string): BarsProps => ({
  rows: data.map(entry => ({ label: entry.label, title: entry.label, values: [entry.count] })),
  series: [{ key: noun, name: noun, color: 'var(--chart-1)' }],
  format: 'compact',
  max: null,
  labelStep: null,
  labelGap: 6,
  noun,
  legend: false
})

/** The range added up by hour of the day: 24 bars, `00`–`23`, every third named. */
const hourBarsProps = (grid: HourGrid, noun: string): BarsProps => ({
  rows: grid.byHour.map((value, hour) => ({
    label: twoDigits(hour),
    title: `${twoDigits(hour)}:00–${twoDigits((hour + 1) % 24)}:00`,
    values: [value]
  })),
  series: [{ key: noun, name: noun, color: 'var(--chart-1)' }],
  format: 'compact',
  max: null,
  labelStep: 3,
  labelGap: 12,
  noun,
  legend: false
})

/** The GitHub cards' read and its chart, once it answered (perhaps for another range). */
type MergedRead = {
  readonly read: Read<MergedPulls>
  /** PRs merged by repo per bucket. */
  readonly byRepo: SeriesChart | undefined
}

const fading = <M>(h: Html.H<M>, loading: boolean, child: View.Input<M>) =>
  h.div.class(cn('transition-opacity', loading && 'opacity-50')).children(child)

type Context = {
  readonly props: StatsPageProps
  readonly model: StatsPageModel
  readonly view: LiveVltra
  readonly now: number
  readonly filter: string | undefined
  readonly report: StatsReport
  readonly hours: Read<StatsHours>
  readonly projects: Read<PromptsByProject>
  readonly github: Read<MergedPulls>
  readonly githubDays: Read<MergedPulls>
}

export const StatsPageNoDeps = Html.component({
  name: 'StatsPage',
  props: StatsPageProps,
  model: StatsPageModel,
  message: StatsPageMessage,
  events: StatsPageEvents,
  slots: ['filter'],
  queries: {
    report: {
      query: GetStatsReport,
      args: ({ props }) => ({ query: reportQuery(props) }),
      onChange: () => StatsPageMessage.ChangedRead({ read: 'report' })
    },
    hours: {
      query: GetStatsHours,
      args: ({ props }) => ({ query: reportQuery(props) }),
      onChange: () => StatsPageMessage.ChangedRead({ read: 'hours' })
    },
    projects: {
      query: GetStatsProjects,
      args: ({ props, model }) => wanted(queryOf('projects', props, model)),
      onChange: () => StatsPageMessage.ChangedRead({ read: 'projects' })
    },
    github: {
      query: GetStatsGitHub,
      args: ({ props }) => ({ query: allQuery(props) }),
      onChange: () => StatsPageMessage.ChangedRead({ read: 'github' })
    },
    githubDays: {
      query: GetStatsGitHub,
      args: ({ props, model }) => wanted(queryOf('githubDays', props, model)),
      onChange: () => StatsPageMessage.ChangedRead({ read: 'githubDays' })
    }
  },
  restore: false
}).make({
  init: () => ({
    custom: false,
    draft: null,
    calendar: 'sessions',
    drawn: new Set(),
    answered: new Map()
  }),
  update: {
    ClickedPreset: ($, { preset }) =>
      $.evolve({ custom: false }).emit(
        StatsPageEvents.PickedPeriod({ period: StatsPeriod.Preset({ preset }) })
      ),
    ClickedCustom: $ => {
      const draft = draftOf($.model, $.props)
      const custom = $.evolve({ custom: true, draft })
      const period = validDays(draft)

      return period === undefined ? custom : custom.emit(StatsPageEvents.PickedPeriod({ period }))
    },
    ChangedDay: ($, { field, value }) => {
      const draft = { ...draftOf($.model, $.props), [field]: value }
      const changed = $.evolve({ draft })
      const period = validDays(draft)

      return period === undefined ? changed : changed.emit(StatsPageEvents.PickedPeriod({ period }))
    },
    ClickedCalendarLayer: ($, { layer }) => $.evolve({ calendar: layer }),
    NearedCard: ($, { title }) => $.evolve({ drawn: drawn => new Set([...drawn, title]) }),
    ChangedRead: ($, { read }) => {
      const result = resultOf($.queries, read)
      const query = queryOf(read, $.props, $.model)

      // Settled for what it asks now (an answer or a failure): the shell samples again.
      if (query === undefined || AsyncResult.isInitial(result) || result.waiting) return $.model

      return $.evolve({
        answered: answered => new Map([...answered, [read, query]])
      }).emit(StatsPageEvents.Answered())
    }
  },
  view: (h, model) => {
    const props = h.props
    const { view, now } = props.sample
    const reportRead = readOf(h.queries.report, model.answered.get('report'), reportQuery(props))
    const report = reportRead.value

    return h.div.class(statsColumnClass).children(
      h.h2.class('sr-only').children('Stats'),
      h.div.class('flex flex-col gap-3 p-3 lg:p-4').children(
        h.div
          .class('flex flex-wrap items-center gap-x-5 gap-y-2')
          .children(RangePicker(h, props, model), h.slots.filter, StatusLine(h, reportRead)),
        report === undefined
          ? reportRead.error === undefined &&
              StatsSkeleton(h, emptyHeatmaps(h, now, props.timeZone))
          : fading(
              h,
              reportRead.loading,
              StatsBody(h, {
                props,
                model,
                view,
                now,
                filter: props.filter ?? undefined,
                report,
                hours: readOf(h.queries.hours, model.answered.get('hours'), reportQuery(props)),
                projects: readOf(
                  h.queries.projects,
                  model.answered.get('projects'),
                  queryOf('projects', props, model)
                ),
                github: readOf(h.queries.github, model.answered.get('github'), allQuery(props)),
                githubDays: readOf(
                  h.queries.githubDays,
                  model.answered.get('githubDays'),
                  queryOf('githubDays', props, model)
                )
              })
            ).class('flex flex-col gap-3')
      )
    )
  }
})

/** The draft days: as typed, else the period's, else the last 7. */
const draftOf = (model: StatsPageModel, props: StatsPageProps): Draft => {
  if (model.draft !== null) return model.draft

  const { period, timeZone, sample } = props

  return StatsPeriod.$is('Days')(period)
    ? { from: period.from, to: period.to }
    : { from: calendarDay(sample.now - 6 * day, timeZone), to: calendarDay(sample.now, timeZone) }
}

/** Days that apply: both real days, in order. */
const validDays = (draft: Draft): StatsPeriod | undefined =>
  [draft.from, draft.to].every(value => Option.isSome(calendarDayParts(value))) &&
  draft.from <= draft.to
    ? StatsPeriod.Days(draft)
    : undefined

/**
 * The range: presets (`24h` … `All`) as a segmented control, and Custom, two day fields that
 * apply once both hold days in order. Every change replaces the URL (the shell's).
 */
const RangePicker = (
  h: Html.H<typeof StatsPageMessage.Type>,
  props: StatsPageProps,
  model: StatsPageModel
) => {
  const { period } = props
  const days = StatsPeriod.$is('Days')(period)
  const custom = model.custom || days
  const today = calendarDay(props.sample.now, props.timeZone)
  const draft = draftOf(model, props)

  return h.div.class('flex flex-wrap items-center gap-x-3 gap-y-2').children(
    h.div
      .attrs({ role: 'group', 'aria-label': 'Range' })
      .class('flex border')
      .children(
        statsPresets.map(preset =>
          h.button
            .key(preset)
            .attrs({
              type: 'button',
              'aria-pressed': ariaPressed(
                !custom && StatsPeriod.$is('Preset')(period) && period.preset === preset
              )
            })
            .class(segment)
            .on('click', StatsPageMessage.ClickedPreset({ preset }))
            .children(presetLabels[preset])
        ),
        h.button
          .key('custom')
          .attrs({ type: 'button', 'aria-pressed': ariaPressed(custom) })
          .class(cn(segment, 'border-l'))
          .on('click', StatsPageMessage.ClickedCustom())
          .children('Custom')
      ),
    custom &&
      h.div.class('text-muted-foreground flex items-center gap-1.5 text-xs').children(
        h.input
          .key('from')
          .attrs({ type: 'date', 'aria-label': 'From', max: today })
          .value(draft.from)
          .class(dayInput)
          .on('input', ({ value }) => StatsPageMessage.ChangedDay({ field: 'from', value })),
        h.span.children('to'),
        h.input
          .key('to')
          .attrs({ type: 'date', 'aria-label': 'To', max: today })
          .value(draft.to)
          .class(dayInput)
          .on('input', ({ value }) => StatsPageMessage.ChangedDay({ field: 'to', value }))
      )
  )
}

/** `Sep 30 – Oct 6 · by day`, then `loading…` or the error. */
const StatusLine = <M>(h: Html.H<M>, read: Read<StatsReport>) => {
  const report = read.value

  return h.p
    .attrs({ role: 'status', 'aria-label': 'Range shown' })
    .class('text-muted-foreground text-xs')
    .children(
      report !== undefined &&
        `${rangeText(report.from, report.to, report.timezone)} · by ${report.unit}`,
      read.loading && h.span.children(report === undefined ? 'loading…' : ' · loading…'),
      read.error !== undefined &&
        h.span
          .class('text-destructive')
          .children(report === undefined ? read.error : ` · ${read.error}`)
    )
}

type H = Html.H<typeof StatsPageMessage.Type>

/**
 * A card: its chart at once in the first row, else once it nears the screen (the skeleton's body
 * until then, at the same height, so nothing moves).
 */
const Card = (
  h: H,
  context: Context,
  options: {
    readonly title: string
    readonly detail?: string | undefined
    readonly actions?: View.Input<typeof StatsPageMessage.Type>
    readonly className?: string
    readonly body: () => View.Input<typeof StatsPageMessage.Type>
  }
) => {
  const { title } = options
  const drawn = firstRowCards.includes(title) || context.model.drawn.has(title)

  return StatsCard(h, {
    title,
    detail: options.detail,
    actions: options.actions,
    className: options.className,
    body: drawn
      ? options.body()
      : CardBodyPlaceholder(h, title, emptyHeatmaps(h, context.now, context.props.timeZone))
          .attr('data-draw-later', title)
          .onMount(NearViewport({}).pipe(Mount.map(() => StatsPageMessage.NearedCard({ title }))))
  })
}

const MergedTile = (h: H, merged: MergedRead, labels: ReadonlyArray<string>) => {
  const { read, byRepo } = merged
  const value = read.value

  if (value === undefined || byRepo === undefined) {
    // Why not, muted: the rest of the page is OpenCode's and unaffected.
    return Tile(h, { label: 'PRs merged', value: '–', detail: read.error ?? 'loading…' })
  }

  const count = value.pulls.length
  const repos = repoCount(value.pulls)

  return Tile(h, {
    label: 'PRs merged',
    value: compactNumber(count),
    detail: `${repos} ${repos === 1 ? 'repo' : 'repos'}`,
    title: `${wholeNumber(count)} of your pull requests merged, in ${wholeNumber(repos)} repositories (every project)`,
    change: changePercent(count, value.previous),
    trend: { values: byRepo.rows.map(row => row.values.reduce((sum, bar) => sum + bar, 0)), labels }
  })
}

const Tiles = (h: H, context: Context, started: number, done: SeriesChart, merged: MergedRead) => {
  const { view, filter, report } = context
  const { totals, previous } = report
  const { activity } = totals
  const doneNow = doneCount(view, report, filter)
  const doneBefore = previous === undefined ? undefined : doneCount(view, previous, filter)
  const tokens = freshTokens(totals.tokens)
  const tools = totals.toolTotals
  const trend = tileSeries(report)

  const labels = report.buckets.map(bucket =>
    bucketTitle(bucket.start, report.unit, report.timezone)
  )

  const line = (values: ReadonlyArray<number>): TrendLine => ({ values, labels })

  return h.dl.class(tileGrid).children(
    Tile(h, {
      label: 'Done',
      value: compactNumber(doneNow),
      detail: `${compactNumber(started)} started`,
      title: `${wholeNumber(doneNow)} sessions done (their latest run ended in the range); ${wholeNumber(started)} sessions started`,
      change: changePercent(doneNow, doneBefore),
      trend: line(done.rows.map(row => row.values.reduce((sum, value) => sum + value, 0)))
    }),
    MergedTile(h, merged, labels),
    Tile(h, {
      label: 'Prompts',
      value: compactNumber(totals.prompts),
      detail: `${compactNumber(started)} sessions started`,
      title: `${wholeNumber(totals.prompts)} prompts`,
      change: changePercent(totals.prompts, previous?.prompts),
      trend: line(trend.prompts)
    }),
    Tile(h, {
      label: 'Steps',
      value: compactNumber(totals.steps),
      detail:
        totals.prompts === 0
          ? 'model calls'
          : `${compactNumber(totals.steps / totals.prompts)} per prompt`,
      title: `${wholeNumber(totals.steps)} steps (model calls)`,
      change: changePercent(totals.steps, previous?.steps),
      trend: line(trend.steps)
    }),
    Tile(h, {
      label: 'Tool calls',
      value: compactNumber(tools.calls),
      detail: h.span
        .class(cn(tools.failed > 0 && 'text-destructive'))
        .children(`${percentText(tools.failed, tools.calls)} failed`),
      title: `${wholeNumber(tools.succeeded)} succeeded, ${wholeNumber(tools.failed)} failed, ${wholeNumber(tools.unfinished)} unfinished`,
      change: changePercent(tools.calls, previous?.toolTotals.calls),
      trend: line(trend.toolCalls)
    }),
    Tile(h, {
      label: 'Tokens',
      value: compactNumber(tokens),
      detail: `${compactNumber(totals.tokens.output)} out`,
      title: [
        `input ${wholeNumber(totals.tokens.input)}`,
        `output ${wholeNumber(totals.tokens.output)}`,
        `reasoning ${wholeNumber(totals.tokens.reasoning)}`,
        `cache writes ${wholeNumber(totals.tokens.cacheWrite)}`,
        `cache reads ${wholeNumber(totals.tokens.cacheRead)} (not counted)`
      ].join('\n'),
      change: changePercent(
        tokens,
        previous === undefined ? undefined : freshTokens(previous.tokens)
      ),
      trend: line(trend.tokens)
    }),
    Tile(h, {
      label: 'Cache reads',
      value: compactNumber(totals.tokens.cacheRead),
      detail: `${percentText(totals.tokens.cacheRead, totals.tokens.cacheRead + totals.tokens.input)} of input`,
      title: `${wholeNumber(totals.tokens.cacheRead)} tokens read from cache`,
      change: changePercent(totals.tokens.cacheRead, previous?.tokens.cacheRead),
      trend: line(trend.cacheReads)
    }),
    activity.unit === 'week'
      ? Tile(h, {
          label: 'Active weeks',
          value: String(activity.active),
          detail: `${activity.streak}w streak`,
          title: 'Weeks with any step (ranges by the week); the streak is the longest run of them'
        })
      : Tile(h, {
          label: 'Active days',
          value: String(activity.active),
          detail: `${activity.streak}d streak`,
          title: 'Days with any step; the streak is the longest run of them'
        })
  )
}

/** A GitHub card's chart once GitHub answered, else a placeholder or why it could not. */
const GitHubBody = (
  h: H,
  merged: MergedRead,
  chart: (value: MergedPulls, byRepo: SeriesChart) => View.Input<typeof StatsPageMessage.Type>
) => {
  const { read, byRepo } = merged

  if (read.value !== undefined && byRepo !== undefined) {
    return fading(h, read.loading, chart(read.value, byRepo))
  }

  return read.error !== undefined
    ? h.p.class('text-muted-foreground text-xs').children(read.error)
    : BarsPlaceholder(h, 1)
}

/**
 * Per day over the last year, whatever the range: sessions done (Vltra's list, like the Done
 * chart), or your merged pull requests (GitHub, read only once picked; every project).
 */
const YearCalendar = (h: H, context: Context) => {
  const { props, model, view, now, filter } = context
  const timeZone = props.timeZone
  const layer = model.calendar

  const body = () => {
    if (layer === 'sessions') {
      return CalendarHeatmap(h, {
        key: 'done',
        props: {
          weeks: yearWeeks(doneByDay(view, filter, timeZone), now, timeZone),
          noun: 'done',
          tips: true
        }
      })
    }

    const read = context.githubDays

    if (read.value !== undefined) {
      return fading(
        h,
        read.loading,
        CalendarHeatmap(h, {
          key: 'merged',
          props: {
            weeks: yearWeeks(mergedByDay(read.value.pulls, timeZone), now, timeZone),
            noun: 'merged',
            tips: true
          }
        })
      )
    }

    return read.error !== undefined
      ? h.p.class('text-muted-foreground text-xs').children(read.error)
      : CalendarPlaceholder(h, now, timeZone)
  }

  return Card(h, context, {
    title: 'Last year',
    detail: calendarLayers.find(entry => entry.layer === layer)?.detail,
    actions: h.div
      .attrs({ role: 'group', 'aria-label': 'Count' })
      .class('flex shrink-0 border')
      .children(
        calendarLayers.map(entry =>
          h.button
            .key(entry.layer)
            .attrs({ type: 'button', 'aria-pressed': ariaPressed(layer === entry.layer) })
            .class(cn(segment, 'h-5 px-1.5 text-[11px]'))
            .on('click', StatsPageMessage.ClickedCalendarLayer({ layer: entry.layer }))
            .children(entry.layer)
        )
      ),
    body
  })
}

/**
 * When in the day and week: prompts per hour (their own read, up to 31 days), else sessions
 * started from Vltra's list (free for any range), as a weekday × hour heatmap and 24 hour bars.
 */
const TimeOfDay = (h: H, context: Context) => {
  const { view, report, filter } = context
  const read = context.hours
  const shown = read.value

  const source =
    shown === undefined
      ? undefined
      : Predicate.isTagged(shown, 'Hours')
        ? {
            noun: 'prompts',
            detail: 'prompts by weekday and hour',
            grid: hourGrid(promptPoints(shown.hours), shown.timezone)
          }
        : {
            noun: 'sessions started',
            detail: 'sessions started (prompts only up to 31 days)',
            grid: hourGrid(sessionStartPoints(view, report, filter), report.timezone)
          }

  const body = (
    chart: (grid: HourGrid, noun: string) => View.Input<typeof StatsPageMessage.Type>,
    placeholder: View.Input<typeof StatsPageMessage.Type>
  ) => {
    if (source !== undefined) return fading(h, read.loading, chart(source.grid, source.noun))

    return read.error !== undefined
      ? h.p.class('text-destructive text-xs').children(read.error)
      : placeholder
  }

  return [
    Card(h, context, {
      title: 'Time of day',
      detail: source?.detail ?? 'by weekday and hour',
      body: () =>
        body(
          (grid, noun) =>
            HourHeatmap(h, { key: 'hours', props: { cells: grid.cells, noun, tips: true } }),
          HeatmapPlaceholder(h)
        )
    }),
    Card(h, context, {
      title: 'By hour of day',
      detail: source?.noun ?? 'whole range',
      body: () =>
        body(
          (grid, noun) => Bars(h, { key: 'by-hour', props: hourBarsProps(grid, noun) }),
          BarsPlaceholder(h)
        )
    })
  ]
}

const bars = (h: H, key: string, props: BarsProps) => Bars(h, { key, props })

/**
 * Tiles and cards, from the report, the other reads and the live vltra as sampled (never the
 * live one: a live event redraws none of the charts).
 */
const StatsBody = (h: H, context: Context) => {
  const { view, filter, report } = context
  const { unit, timezone: timeZone, totals } = report
  const projectsRead = context.projects

  // Prompts by project once that read answers for this range, and only unfiltered (filtered, the
  // report's own prompts are that one project's); until then the report's total.
  const byProject = filter === undefined ? readyValue(projectsRead) : undefined

  const prompts =
    byProject === undefined
      ? { chart: singleSeries(report, 'prompts', bucket => bucket.prompts), unit, timeZone }
      : {
          chart: promptsByProjectChart(view, byProject),
          unit: byProject.unit,
          timeZone: byProject.timezone
        }

  const done = doneOverTime(
    view,
    report,
    filter,
    byProject === undefined ? undefined : promptProjectKeys(view, byProject)
  )

  // Every project's, whatever the filter (GitHub knows no OpenCode projects).
  const githubRead = context.github

  const merged: MergedRead = {
    read: githubRead,
    byRepo:
      githubRead.value === undefined ? undefined : mergedByRepo(report, githubRead.value.pulls)
  }

  const started = sessionsStarted(view, report, filter)

  if (report.buckets.length === 0) {
    return h.p
      .class('text-muted-foreground py-10 text-center')
      .children('No activity in this range.')
  }

  const medianMerge =
    githubRead.value === undefined ? undefined : medianMergeTime(githubRead.value.pulls)

  const time = (
    chart: SeriesChart,
    format: ValueFormat,
    options?: Parameters<typeof timeBarsProps>[4]
  ) => timeBarsProps(chart, unit, timeZone, format, options)

  const outcomes = runOutcomes(view, report, filter)
  const outcomesTotal = outcomes.succeeded + outcomes.failed + outcomes.interrupted

  return [
    Tiles(h, context, started, done, merged).key('tiles'),
    h.div
      .key('cards')
      .class(cardGrid)
      .children(
        Card(h, context, {
          title: 'Done',
          detail: "sessions marked done by project, by their last run's end",
          body: () => bars(h, 'done', time(done, 'compact'))
        }),
        Card(h, context, {
          title: 'PRs merged',
          detail: 'yours, by repo, every project',
          body: () =>
            GitHubBody(h, merged, (_, byRepo) => bars(h, 'merged', time(byRepo, 'compact')))
        }),
        Card(h, context, {
          title: 'Prompts',
          detail: 'your messages, by project',
          body: () =>
            bars(
              h,
              'prompts',
              timeBarsProps(prompts.chart, prompts.unit, prompts.timeZone, 'compact')
            )
        }),
        YearCalendar(h, context),
        TimeOfDay(h, context),
        Card(h, context, {
          title: 'Time to merge',
          detail:
            medianMerge === undefined
              ? 'your PRs, opened → merged'
              : `your PRs, opened → merged · median ${durationText(medianMerge)}`,
          body: () =>
            GitHubBody(h, merged, value =>
              bars(h, 'merge-times', categoryBarsProps(mergeTimes(value.pulls), 'PRs'))
            )
        }),
        Card(h, context, {
          title: 'Steps',
          detail: 'model calls',
          body: () =>
            bars(
              h,
              'steps',
              time(
                singleSeries(report, 'steps', bucket => bucket.steps),
                'compact'
              )
            )
        }),
        Card(h, context, {
          title: 'Steps per prompt',
          detail: 'how much the agents do per message',
          body: () => bars(h, 'steps-per-prompt', time(stepsPerPrompt(report), 'compact'))
        }),
        Card(h, context, {
          title: 'Tokens by model',
          detail: 'excl. cache reads',
          body: () => bars(h, 'tokens', time(tokensByModel(report), 'compact'))
        }),
        Card(h, context, {
          title: 'Model share',
          detail: "% of each bar's tokens",
          body: () => bars(h, 'model-share', time(modelShare(report), 'percent', { max: 100 }))
        }),
        Card(h, context, {
          title: 'Tool calls',
          body: () =>
            bars(
              h,
              'tools',
              time(toolCalls(report), 'compact', {
                colors: {
                  succeeded: 'var(--chart-2)',
                  failed: 'var(--destructive)',
                  unfinished: 'var(--chart-rest)'
                }
              })
            )
        }),
        Card(h, context, {
          title: 'Tool failure rate',
          detail: '% of tool calls that failed',
          body: () =>
            bars(
              h,
              'tool-failures',
              time(toolFailureRate(report), 'percent', { colors: { failed: 'var(--destructive)' } })
            )
        }),
        Card(h, context, {
          title: 'Cache hits',
          detail: 'cache reads, % of all input',
          body: () => bars(h, 'cache-hits', time(cacheHitRatio(report), 'percent', { max: 100 }))
        }),
        Card(h, context, {
          title: 'Run outcomes over time',
          detail: 'latest run of each session, by its end',
          body: () =>
            bars(
              h,
              'outcomes',
              time(outcomesOverTime(view, report, filter), 'compact', {
                colors: {
                  succeeded: 'var(--chart-2)',
                  failed: 'var(--destructive)',
                  interrupted: 'var(--chart-4)'
                }
              })
            )
        }),
        Card(h, context, {
          title: 'Session length',
          detail: 'sessions started, creation to latest run end',
          body: () =>
            bars(h, 'lengths', categoryBarsProps(sessionLengths(view, report, filter), 'sessions'))
        }),
        Card(h, context, {
          title: 'Subagents per session',
          detail: 'sessions started, by subagents run',
          body: () =>
            bars(
              h,
              'subagents',
              categoryBarsProps(subagentCounts(view, report, filter), 'sessions')
            )
        }),
        Card(h, context, {
          title: 'Tokens × length',
          detail: 'a dot per session started (log scales)',
          body: () =>
            Scatter(h, { key: 'scatter', props: { points: sessionPoints(view, report, filter) } })
        }),
        Card(h, context, {
          title: 'Models',
          detail: 'whole range',
          body: () =>
            ShareTable(h, {
              label: 'Model',
              columns: ['steps', 'tokens'],
              empty: 'No model calls.',
              rows: modelsByTokens(report).map(entry => ({
                key: entry.model,
                label: entry.model,
                value: freshTokens(entry.tokens),
                title: `${entry.model}: ${wholeNumber(freshTokens(entry.tokens))} tokens excl. cache reads, ${wholeNumber(entry.tokens.cacheRead)} cache reads`,
                cells: [compactNumber(entry.steps), compactNumber(freshTokens(entry.tokens))]
              }))
            })
        }),
        Card(h, context, {
          title: 'Tools',
          detail: 'whole range',
          className: wide,
          body: () =>
            ShareTable(h, {
              label: 'Tool',
              columns: ['calls', 'failed'],
              empty: 'No tool calls.',
              rows: totals.tools.map(tool => ({
                key: tool.name,
                label: tool.name,
                value: tool.calls,
                title: `${tool.name}: ${wholeNumber(tool.succeeded)} succeeded, ${wholeNumber(tool.failed)} failed, ${wholeNumber(tool.unfinished)} unfinished`,
                cells: [
                  compactNumber(tool.calls),
                  h.span
                    .class(cn(tool.failed > 0 && 'text-destructive'))
                    .children(percentText(tool.failed, tool.calls))
                ]
              }))
            })
        }),
        Card(h, context, {
          title: 'Run outcomes',
          detail: 'latest run of sessions that ended in range',
          body: () =>
            ShareTable(h, {
              label: 'Outcome',
              columns: ['runs', 'share'],
              empty: 'No runs ended in this range.',
              rows: (['succeeded', 'failed', 'interrupted'] as const).map(outcome => ({
                key: outcome,
                label: outcome,
                value: outcomes[outcome],
                alarm: outcome === 'failed',
                cells: [
                  wholeNumber(outcomes[outcome]),
                  percentText(outcomes[outcome], outcomesTotal)
                ]
              }))
            })
        })
      )
  ]
}

/** The tab with its reads' queries; `StatsReads` comes from the shell. */
export const StatsPage = StatsPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      GetStatsReport.layer,
      GetStatsHours.layer,
      GetStatsProjects.layer,
      GetStatsGitHub.layer
    )
  )
)
