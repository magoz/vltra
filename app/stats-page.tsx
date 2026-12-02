'use client'

import { Option, Schema } from 'effect'
import { memo, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useVltra } from '@/app/vltra-context'
import { ProjectFilter } from '@/app/project-filter'
import type { ProjectFilterHandle } from '@/app/project-filter'
import { SessionSplit } from '@/app/session-panel'
import { cardGrid, StatsCard, Tile, tileGrid, wide } from '@/app/stats-card'
import type { StatsCardProps, TrendLine } from '@/app/stats-card'
import { CategoryBars, HourBars, SessionScatter, ShareTable, TimeBars } from '@/app/stats-charts'
import { CalendarHeatmap, HourHeatmap } from '@/app/stats-heatmaps'
import {
  BarsPlaceholder,
  CalendarPlaceholder,
  CardBodyPlaceholder,
  HeatmapPlaceholder,
  StatsSkeleton
} from '@/app/stats-skeleton'
import {
  bucketTitle,
  calendarDay,
  compactNumber,
  durationText,
  percentText,
  percentValue,
  rangeText,
  wholeNumber
} from '@/app/stats-format'
import { useKeys } from '@/app/use-keys'
import {
  browserTimeZone,
  shownValue,
  statsGitHubDaysUrl,
  statsGitHubUrl,
  statsHoursUrl,
  statsProjectsUrl,
  statsUrl,
  useStats,
  useStatsGitHub,
  useStatsHours,
  useStatsProjects
} from '@/app/use-stats'
import type { StatsState } from '@/app/use-stats'
import type { LiveVltra } from '@/lib/data/vltra/board'
import { calendarDayParts, StatsPeriod, statsPresets } from '@/lib/data/vltra/stats-period'
import type { StatsPreset } from '@/lib/data/vltra/stats-period'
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
  yearWeeks,
  tokensByModel,
  toolCalls,
  toolFailureRate
} from '@/lib/data/vltra/stats-view'
import type { HourGrid, SeriesChart } from '@/lib/data/vltra/stats-view'
import { HoursRead } from '@/lib/data/vltra/types'
import type { MergedPulls, PromptsByProject, StatsHours, StatsReport } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

const presetLabels: Readonly<Record<StatsPreset, string>> = {
  '24h': '24h',
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'All'
}

const day = 24 * 60 * 60 * 1000

/** The preset `delta` steps from the period's (`[` / `]`); days count as the default's. */
const steppedPreset = (period: StatsPeriod, delta: 1 | -1): StatsPreset => {
  const current = StatsPeriod.$is('Preset')(period) ? period.preset : '7d'
  const index = statsPresets.indexOf(current) + delta

  return statsPresets[Math.max(0, Math.min(index, statsPresets.length - 1))] ?? current
}

const segment =
  'focus-visible:ring-ring/50 h-7 px-2 text-xs outline-none focus-visible:ring-[3px] aria-pressed:bg-foreground aria-pressed:text-background hover:bg-accent aria-pressed:hover:bg-foreground'

/**
 * The range: presets (`24h` … `All`) as a segmented control, and Custom, two day fields that
 * apply once both hold days in order. Every change replaces the URL (`nav.setPeriod`).
 */
function RangePicker({ timeZone }: { readonly timeZone: string }) {
  const { nav, now } = useVltra()
  const { period } = nav
  const today = calendarDay(now, timeZone)
  const days = StatsPeriod.$is('Days')(period) ? period : undefined
  const [custom, setCustom] = useState(days !== undefined)

  const [draft, setDraft] = useState(() => ({
    from: days?.from ?? calendarDay(now - 6 * day, timeZone),
    to: days?.to ?? today
  }))

  const change = (next: { readonly from: string; readonly to: string }) => {
    setDraft(next)

    const valid = [next.from, next.to].every(value => Option.isSome(calendarDayParts(value)))

    if (valid && next.from <= next.to) nav.setPeriod(StatsPeriod.Days(next))
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div role="group" aria-label="Range" className="flex border">
        {statsPresets.map(preset => (
          <button
            key={preset}
            type="button"
            aria-pressed={!custom && StatsPeriod.$is('Preset')(period) && period.preset === preset}
            onClick={() => {
              setCustom(false)
              nav.setPeriod(StatsPeriod.Preset({ preset }))
            }}
            className={segment}
          >
            {presetLabels[preset]}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={custom || days !== undefined}
          onClick={() => {
            setCustom(true)
            change(draft)
          }}
          className={cn(segment, 'border-l')}
        >
          Custom
        </button>
      </div>
      {custom || days !== undefined ? (
        <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <input
            type="date"
            aria-label="From"
            value={draft.from}
            max={today}
            onChange={event => change({ ...draft, from: event.target.value })}
            className="border-input bg-background text-foreground focus-visible:ring-ring/50 h-7 border px-1.5 font-mono text-xs outline-none focus-visible:ring-[3px]"
          />
          <span>to</span>
          <input
            type="date"
            aria-label="To"
            value={draft.to}
            max={today}
            onChange={event => change({ ...draft, to: event.target.value })}
            className="border-input bg-background text-foreground focus-visible:ring-ring/50 h-7 border px-1.5 font-mono text-xs outline-none focus-visible:ring-[3px]"
          />
        </div>
      ) : null}
    </div>
  )
}

/** `Sep 30 – Oct 6 · by day`, then `loading…` or the error. */
function StatusLine({
  state,
  report
}: {
  readonly state: StatsState<StatsReport>
  readonly report: StatsReport | undefined
}) {
  return (
    <p role="status" aria-label="Range shown" className="text-muted-foreground text-xs">
      {report === undefined
        ? null
        : `${rangeText(report.from, report.to, report.timezone)} · by ${report.unit}`}
      {state.status === 'loading' ? (
        <span>{report === undefined ? 'loading…' : ' · loading…'}</span>
      ) : null}
      {state.status === 'failed' ? (
        <span className="text-destructive">
          {report === undefined ? state.error : ` · ${state.error}`}
        </span>
      ) : null}
    </p>
  )
}

/** The GitHub cards' read and its chart, once it answered (perhaps for another range). */
type MergedRead = {
  readonly state: StatsState<MergedPulls>
  readonly value: MergedValue | undefined
}

type MergedValue = {
  readonly merged: MergedPulls
  /** PRs merged by repo per bucket. */
  readonly byRepo: SeriesChart
}

/** The PRs merged tile: every project, whatever the filter; `–` until GitHub answers. */
function MergedTile({
  merged,
  labels
}: {
  readonly merged: MergedRead
  readonly labels: ReadonlyArray<string>
}) {
  const { value, state } = merged

  if (value === undefined) {
    // Why not, muted: the rest of the page is OpenCode's and unaffected.
    return (
      <Tile
        label="PRs merged"
        value="–"
        detail={state.status === 'failed' ? state.error : 'loading…'}
      />
    )
  }

  const count = value.merged.pulls.length
  const repos = repoCount(value.merged.pulls)

  return (
    <Tile
      label="PRs merged"
      value={compactNumber(count)}
      detail={`${repos} ${repos === 1 ? 'repo' : 'repos'}`}
      title={`${wholeNumber(count)} of your pull requests merged, in ${wholeNumber(repos)} repositories (every project)`}
      change={changePercent(count, value.merged.previous)}
      trend={{
        values: value.byRepo.rows.map(row => row.values.reduce((sum, bar) => sum + bar, 0)),
        labels
      }}
    />
  )
}

function Tiles({
  view,
  filter,
  report,
  started,
  done,
  merged
}: {
  readonly view: LiveVltra
  readonly filter: string | undefined
  readonly report: StatsReport
  readonly started: number
  /** The Done chart: its bars feed the Done tile's sparkline. */
  readonly done: SeriesChart
  readonly merged: MergedRead
}) {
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

  return (
    <dl className={tileGrid}>
      <Tile
        label="Done"
        value={compactNumber(doneNow)}
        detail={`${compactNumber(started)} started`}
        title={`${wholeNumber(doneNow)} sessions done (their latest run ended in the range); ${wholeNumber(started)} sessions started`}
        change={changePercent(doneNow, doneBefore)}
        trend={line(done.rows.map(row => row.values.reduce((sum, value) => sum + value, 0)))}
      />
      <MergedTile merged={merged} labels={labels} />
      <Tile
        label="Prompts"
        value={compactNumber(totals.prompts)}
        detail={`${compactNumber(started)} sessions started`}
        title={`${wholeNumber(totals.prompts)} prompts`}
        change={changePercent(totals.prompts, previous?.prompts)}
        trend={line(trend.prompts)}
      />
      <Tile
        label="Steps"
        value={compactNumber(totals.steps)}
        detail={
          totals.prompts === 0
            ? 'model calls'
            : `${compactNumber(totals.steps / totals.prompts)} per prompt`
        }
        title={`${wholeNumber(totals.steps)} steps (model calls)`}
        change={changePercent(totals.steps, previous?.steps)}
        trend={line(trend.steps)}
      />
      <Tile
        label="Tool calls"
        value={compactNumber(tools.calls)}
        detail={
          <span className={cn(tools.failed > 0 && 'text-destructive')}>
            {percentText(tools.failed, tools.calls)} failed
          </span>
        }
        title={`${wholeNumber(tools.succeeded)} succeeded, ${wholeNumber(tools.failed)} failed, ${wholeNumber(tools.unfinished)} unfinished`}
        change={changePercent(tools.calls, previous?.toolTotals.calls)}
        trend={line(trend.toolCalls)}
      />
      <Tile
        label="Tokens"
        value={compactNumber(tokens)}
        detail={`${compactNumber(totals.tokens.output)} out`}
        title={[
          `input ${wholeNumber(totals.tokens.input)}`,
          `output ${wholeNumber(totals.tokens.output)}`,
          `reasoning ${wholeNumber(totals.tokens.reasoning)}`,
          `cache writes ${wholeNumber(totals.tokens.cacheWrite)}`,
          `cache reads ${wholeNumber(totals.tokens.cacheRead)} (not counted)`
        ].join('\n')}
        change={changePercent(
          tokens,
          previous === undefined ? undefined : freshTokens(previous.tokens)
        )}
        trend={line(trend.tokens)}
      />
      <Tile
        label="Cache reads"
        value={compactNumber(totals.tokens.cacheRead)}
        detail={`${percentText(totals.tokens.cacheRead, totals.tokens.cacheRead + totals.tokens.input)} of input`}
        title={`${wholeNumber(totals.tokens.cacheRead)} tokens read from cache`}
        change={changePercent(totals.tokens.cacheRead, previous?.tokens.cacheRead)}
        trend={line(trend.cacheReads)}
      />
      {activity.unit === 'week' ? (
        <Tile
          label="Active weeks"
          value={String(activity.active)}
          detail={`${activity.streak}w streak`}
          title="Weeks with any step (ranges by the week); the streak is the longest run of them"
        />
      ) : (
        <Tile
          label="Active days"
          value={String(activity.active)}
          detail={`${activity.streak}d streak`}
          title="Days with any step; the streak is the longest run of them"
        />
      )}
    </dl>
  )
}

/**
 * A card past the first row: its chart drawn once near the visible part of the page, until then
 * the skeleton's body for it (`now`: the year calendar's).
 */
function LaterCard({ now, ...card }: StatsCardProps & { readonly now: number }) {
  return <StatsCard {...card} placeholder={<CardBodyPlaceholder title={card.title} now={now} />} />
}

/** How root sessions' latest runs in the range ended, as share bars. */
function Outcomes({
  view,
  report,
  filter
}: {
  readonly view: LiveVltra
  readonly report: StatsReport
  readonly filter: string | undefined
}) {
  const counts = runOutcomes(view, report, filter)
  const total = counts.succeeded + counts.failed + counts.interrupted

  return (
    <ShareTable
      label="Outcome"
      columns={['runs', 'share']}
      empty="No runs ended in this range."
      rows={(['succeeded', 'failed', 'interrupted'] as const).map(outcome => ({
        key: outcome,
        label: outcome,
        value: counts[outcome],
        alarm: outcome === 'failed',
        cells: [wholeNumber(counts[outcome]), percentText(counts[outcome], total)]
      }))}
    />
  )
}

const isHoursRead = Schema.is(HoursRead)

/**
 * When in the day and week: prompts per hour (their own read, up to 31 days), else sessions
 * started from Vltra's list (free for any range), as a weekday × hour heatmap and 24 hour bars.
 */
function TimeOfDay({
  view,
  now,
  report,
  hours,
  filter
}: {
  readonly view: LiveVltra
  readonly now: number
  readonly report: StatsReport
  readonly hours: StatsState<StatsHours>
  readonly filter: string | undefined
}) {
  const shown = shownValue(hours)

  const source = useMemo(() => {
    if (shown === undefined) return undefined

    return isHoursRead(shown)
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
  }, [shown, view, report, filter])

  const body = (chart: (grid: HourGrid, noun: string) => ReactNode, placeholder: ReactNode) => {
    if (source !== undefined) {
      return (
        <div className={cn('transition-opacity', hours.status === 'loading' && 'opacity-50')}>
          {chart(source.grid, source.noun)}
        </div>
      )
    }

    return hours.status === 'failed' ? (
      <p className="text-destructive text-xs">{hours.error}</p>
    ) : (
      placeholder
    )
  }

  return (
    <>
      <LaterCard now={now} title="Time of day" detail={source?.detail ?? 'by weekday and hour'}>
        {body(
          (grid, noun) => (
            <HourHeatmap grid={grid} noun={noun} />
          ),
          <HeatmapPlaceholder />
        )}
      </LaterCard>
      <LaterCard now={now} title="By hour of day" detail={source?.noun ?? 'whole range'}>
        {body(
          (grid, noun) => (
            <HourBars grid={grid} noun={noun} />
          ),
          <BarsPlaceholder />
        )}
      </LaterCard>
    </>
  )
}

/** What the year calendar counts. */
type CalendarLayer = 'sessions' | 'merges'

const calendarLayers: ReadonlyArray<{ readonly layer: CalendarLayer; readonly detail: string }> = [
  { layer: 'sessions', detail: 'sessions done per day, whatever the range' },
  { layer: 'merges', detail: 'your PRs merged per day, whatever the range' }
]

/**
 * Per day over the last year, whatever the range: sessions done (Vltra's list, like the Done
 * chart, recounted as the list changes), or your merged pull requests (GitHub, read only once
 * picked; every project).
 */
function YearCalendar({
  view,
  now,
  filter,
  timeZone
}: {
  readonly view: LiveVltra
  readonly now: number
  readonly filter: string | undefined
  readonly timeZone: string
}) {
  const [layer, setLayer] = useState<CalendarLayer>('sessions')

  const weeks = useMemo(
    () => yearWeeks(doneByDay(view, filter, timeZone), now, timeZone),
    [view, filter, now, timeZone]
  )

  // The calendar's own days: from its first Monday to today.
  const first = weeks[0]?.[0]?.date
  const today = calendarDay(now, timeZone)

  const github = useStatsGitHub(
    layer === 'merges' && first !== undefined
      ? statsGitHubDaysUrl(first, today, timeZone)
      : undefined
  )

  const shown = shownValue(github)

  const mergedWeeks = useMemo(
    () =>
      shown === undefined
        ? undefined
        : yearWeeks(mergedByDay(shown.pulls, timeZone), now, timeZone),
    [shown, now, timeZone]
  )

  const body = () => {
    if (layer === 'sessions') return <CalendarHeatmap weeks={weeks} noun="done" />

    if (mergedWeeks !== undefined) {
      return (
        <div className={cn('transition-opacity', github.status === 'loading' && 'opacity-50')}>
          <CalendarHeatmap weeks={mergedWeeks} noun="merged" />
        </div>
      )
    }

    return github.status === 'failed' ? (
      <p className="text-muted-foreground text-xs">{github.error}</p>
    ) : (
      <CalendarPlaceholder now={now} />
    )
  }

  return (
    <LaterCard
      now={now}
      title="Last year"
      detail={calendarLayers.find(entry => entry.layer === layer)?.detail}
      actions={
        <div role="group" aria-label="Count" className="flex shrink-0 border">
          {calendarLayers.map(entry => (
            <button
              key={entry.layer}
              type="button"
              aria-pressed={layer === entry.layer}
              onClick={() => setLayer(entry.layer)}
              className={cn(segment, 'h-5 px-1.5 text-[11px]')}
            >
              {entry.layer}
            </button>
          ))}
        </div>
      }
    >
      {body()}
    </LaterCard>
  )
}

/** A GitHub card's chart once GitHub answered, else a placeholder or why it could not. */
function GitHubBody({
  merged,
  children
}: {
  readonly merged: MergedRead
  readonly children: (value: MergedValue) => ReactNode
}) {
  const { value, state } = merged

  if (value !== undefined) {
    return (
      <div className={cn('transition-opacity', state.status === 'loading' && 'opacity-50')}>
        {children(value)}
      </div>
    )
  }

  return state.status === 'failed' ? (
    <p className="text-muted-foreground text-xs">{state.error}</p>
  ) : (
    <BarsPlaceholder legendLines={1} />
  )
}

type StatsBodyProps = {
  readonly report: StatsReport
  readonly hours: StatsState<StatsHours>
  readonly projects: StatsState<PromptsByProject>
  readonly github: StatsState<MergedPulls>
  readonly filter: string | undefined
  /** The live vltra and clock as sampled at the last data change (`useSampledLive`). */
  readonly view: LiveVltra
  readonly now: number
}

/**
 * Tiles and cards. Memoised and fed only the sampled live vltra (never `useVltra()`, nor any
 * component under it), so a live event redraws none of its charts.
 */
const StatsBody = memo(function StatsBody({
  report,
  hours,
  projects,
  github,
  filter,
  view,
  now
}: StatsBodyProps) {
  const { unit, timezone: timeZone, totals } = report

  // Prompts by project once that read answers for this range, and only unfiltered (filtered, the
  // report's own prompts are that one project's); until then the report's total.
  const byProject = filter === undefined && projects.status === 'ready' ? projects.value : undefined

  const charts = useMemo(
    () => ({
      steps: singleSeries(report, 'steps', bucket => bucket.steps),
      prompts:
        byProject === undefined
          ? { chart: singleSeries(report, 'prompts', bucket => bucket.prompts), unit, timeZone }
          : {
              chart: promptsByProjectChart(view, byProject),
              unit: byProject.unit,
              timeZone: byProject.timezone
            },
      tokens: tokensByModel(report),
      tools: toolCalls(report),
      stepsPerPrompt: stepsPerPrompt(report),
      modelShare: modelShare(report),
      cacheHits: cacheHitRatio(report),
      toolFailures: toolFailureRate(report),
      outcomes: outcomesOverTime(view, report, filter),
      done: doneOverTime(
        view,
        report,
        filter,
        byProject === undefined ? undefined : promptProjectKeys(view, byProject)
      ),
      lengths: sessionLengths(view, report, filter),
      subagents: subagentCounts(view, report, filter),
      points: sessionPoints(view, report, filter)
    }),
    [report, view, filter, byProject, unit, timeZone]
  )

  // Every project's, whatever the filter (GitHub knows no OpenCode projects).
  const mergedShown = shownValue(github)

  const merged = useMemo(
    (): MergedRead => ({
      state: github,
      value:
        mergedShown === undefined
          ? undefined
          : { merged: mergedShown, byRepo: mergedByRepo(report, mergedShown.pulls) }
    }),
    [github, mergedShown, report]
  )

  const started = sessionsStarted(view, report, filter)

  if (report.buckets.length === 0) {
    return <p className="text-muted-foreground py-10 text-center">No activity in this range.</p>
  }

  const medianMerge = mergedShown === undefined ? undefined : medianMergeTime(mergedShown.pulls)

  return (
    <>
      <Tiles
        view={view}
        filter={filter}
        report={report}
        started={started}
        done={charts.done}
        merged={merged}
      />
      <div className={cardGrid}>
        <StatsCard title="Done" detail="sessions marked done by project, by their last run's end">
          <TimeBars chart={charts.done} unit={unit} timeZone={timeZone} format={compactNumber} />
        </StatsCard>
        <StatsCard title="PRs merged" detail="yours, by repo, every project">
          <GitHubBody merged={merged}>
            {value => (
              <TimeBars
                chart={value.byRepo}
                unit={unit}
                timeZone={timeZone}
                format={compactNumber}
              />
            )}
          </GitHubBody>
        </StatsCard>
        <StatsCard title="Prompts" detail="your messages, by project">
          <TimeBars
            chart={charts.prompts.chart}
            unit={charts.prompts.unit}
            timeZone={charts.prompts.timeZone}
            format={compactNumber}
          />
        </StatsCard>
        <YearCalendar view={view} now={now} filter={filter} timeZone={timeZone} />
        <TimeOfDay view={view} now={now} report={report} hours={hours} filter={filter} />
        <LaterCard
          now={now}
          title="Time to merge"
          detail={
            medianMerge === undefined
              ? 'your PRs, opened → merged'
              : `your PRs, opened → merged · median ${durationText(medianMerge)}`
          }
        >
          <GitHubBody merged={merged}>
            {value => <CategoryBars data={mergeTimes(value.merged.pulls)} noun="PRs" />}
          </GitHubBody>
        </LaterCard>
        <LaterCard now={now} title="Steps" detail="model calls">
          <TimeBars chart={charts.steps} unit={unit} timeZone={timeZone} format={compactNumber} />
        </LaterCard>
        <LaterCard now={now} title="Steps per prompt" detail="how much the agents do per message">
          <TimeBars
            chart={charts.stepsPerPrompt}
            unit={unit}
            timeZone={timeZone}
            format={compactNumber}
          />
        </LaterCard>
        <LaterCard now={now} title="Tokens by model" detail="excl. cache reads">
          <TimeBars chart={charts.tokens} unit={unit} timeZone={timeZone} format={compactNumber} />
        </LaterCard>
        <LaterCard now={now} title="Model share" detail="% of each bar's tokens">
          <TimeBars
            chart={charts.modelShare}
            unit={unit}
            timeZone={timeZone}
            format={percentValue}
            max={100}
          />
        </LaterCard>
        <LaterCard now={now} title="Tool calls">
          <TimeBars
            chart={charts.tools}
            unit={unit}
            timeZone={timeZone}
            format={compactNumber}
            colors={{
              succeeded: 'var(--chart-2)',
              failed: 'var(--destructive)',
              unfinished: 'var(--chart-rest)'
            }}
          />
        </LaterCard>
        <LaterCard now={now} title="Tool failure rate" detail="% of tool calls that failed">
          <TimeBars
            chart={charts.toolFailures}
            unit={unit}
            timeZone={timeZone}
            format={percentValue}
            colors={{ failed: 'var(--destructive)' }}
          />
        </LaterCard>
        <LaterCard now={now} title="Cache hits" detail="cache reads, % of all input">
          <TimeBars
            chart={charts.cacheHits}
            unit={unit}
            timeZone={timeZone}
            format={percentValue}
            max={100}
          />
        </LaterCard>
        <LaterCard
          now={now}
          title="Run outcomes over time"
          detail="latest run of each session, by its end"
        >
          <TimeBars
            chart={charts.outcomes}
            unit={unit}
            timeZone={timeZone}
            format={compactNumber}
            colors={{
              succeeded: 'var(--chart-2)',
              failed: 'var(--destructive)',
              interrupted: 'var(--chart-4)'
            }}
          />
        </LaterCard>
        <LaterCard
          now={now}
          title="Session length"
          detail="sessions started, creation to latest run end"
        >
          <CategoryBars data={charts.lengths} noun="sessions" />
        </LaterCard>
        <LaterCard
          now={now}
          title="Subagents per session"
          detail="sessions started, by subagents run"
        >
          <CategoryBars data={charts.subagents} noun="sessions" />
        </LaterCard>
        <LaterCard
          now={now}
          title="Tokens × length"
          detail="a dot per session started (log scales)"
        >
          <SessionScatter points={charts.points} />
        </LaterCard>
        <LaterCard now={now} title="Models" detail="whole range">
          <ShareTable
            label="Model"
            columns={['steps', 'tokens']}
            empty="No model calls."
            rows={modelsByTokens(report).map(entry => ({
              key: entry.model,
              label: entry.model,
              value: freshTokens(entry.tokens),
              title: `${entry.model}: ${wholeNumber(freshTokens(entry.tokens))} tokens excl. cache reads, ${wholeNumber(entry.tokens.cacheRead)} cache reads`,
              cells: [compactNumber(entry.steps), compactNumber(freshTokens(entry.tokens))]
            }))}
          />
        </LaterCard>
        <LaterCard now={now} title="Tools" detail="whole range" className={wide}>
          <ShareTable
            label="Tool"
            columns={['calls', 'failed']}
            empty="No tool calls."
            rows={totals.tools.map(tool => ({
              key: tool.name,
              label: tool.name,
              value: tool.calls,
              title: `${tool.name}: ${wholeNumber(tool.succeeded)} succeeded, ${wholeNumber(tool.failed)} failed, ${wholeNumber(tool.unfinished)} unfinished`,
              cells: [
                compactNumber(tool.calls),
                <span key="failed" className={cn(tool.failed > 0 && 'text-destructive')}>
                  {percentText(tool.failed, tool.calls)}
                </span>
              ]
            }))}
          />
        </LaterCard>
        <LaterCard
          now={now}
          title="Run outcomes"
          detail="latest run of sessions that ended in range"
        >
          <Outcomes view={view} report={report} filter={filter} />
        </LaterCard>
      </div>
    </>
  )
})

/** The live vltra and its clock at one moment. */
type SampledLive = { readonly view: LiveVltra; readonly now: number }

/**
 * The live vltra and clock as they were when the tab's data last changed (an answer, a range, a
 * filter: `deps`), not as every live event (about one a second while agents work) leaves them:
 * the charts that count Vltra's sessions follow them at the next data refresh instead of being
 * recomputed and redrawn each time.
 */
function useSampledLive(view: LiveVltra, now: number, deps: ReadonlyArray<unknown>): SampledLive {
  const [sample, setSample] = useState(() => ({ deps, live: { view, now } }))

  const changed =
    deps.length !== sample.deps.length ||
    deps.some((dep, index) => !Object.is(dep, sample.deps[index]))

  // Updating state while rendering (React's derived-state pattern): this render already uses it.
  if (changed) {
    const live = { view, now }

    setSample({ deps, live })

    return live
  }

  return sample.live
}

/**
 * The Stats tab (`?view=stats`): OpenCode's own numbers for a range (default the last 7 days,
 * `?range=` / `?from=&to=`) and project (`?project=`, shared with Agents), with no state of
 * Vltra's. Headline tiles, then bars per hour / day / week (done, prompts), both by project
 * (prompts from `/api/vltra/stats/projects`, the same projects and inks for both), your merged
 * PRs (`/api/vltra/stats/github`, every project), time of day (prompts by weekday × hour and by
 * hour, `/api/vltra/stats/hours`), more bars (steps, tokens by model, tool calls) and whole-range
 * tables (models, tools, run outcomes). Done, sessions started and outcomes come from Vltra's
 * session list, the rest from OpenCode's stats. An open session docks beside it
 * (`SessionSplit`). Keys: `[` / `]` a shorter / longer preset, `/` the filter.
 */
export function StatsPage() {
  const { view, now, nav } = useVltra()
  const filterRef = useRef<ProjectFilterHandle>(null)
  const [timeZone] = useState(browserTimeZone)
  const project = statsProjectID(view, nav.project)
  const state = useStats(statsUrl(nav.period, project, timeZone))
  const hours = useStatsHours(statsHoursUrl(nav.period, project, timeZone))

  // Filtered, the Prompts chart is the one project's (the report's): no split to read.
  const projects = useStatsProjects(
    nav.project === undefined ? statsProjectsUrl(nav.period, timeZone) : undefined
  )

  const github = useStatsGitHub(statsGitHubUrl(nav.period, timeZone))
  const report = shownValue(state)
  const live = useSampledLive(view, now, [state, hours, projects, github, nav.project])

  useKeys({
    filter: () => filterRef.current?.open(),
    shorterRange: () =>
      nav.setPeriod(StatsPeriod.Preset({ preset: steppedPreset(nav.period, -1) })),
    longerRange: () => nav.setPeriod(StatsPeriod.Preset({ preset: steppedPreset(nav.period, 1) }))
  })

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="@container min-h-0 min-w-0 flex-1 lg:overflow-y-auto">
        <h2 className="sr-only">Stats</h2>
        <div className="flex flex-col gap-3 p-3 lg:p-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <RangePicker timeZone={timeZone} />
            <ProjectFilter filterRef={filterRef} />
            <StatusLine state={state} report={report} />
          </div>
          {report === undefined ? (
            state.status === 'failed' ? null : (
              <StatsSkeleton />
            )
          ) : (
            <div
              className={cn(
                'flex flex-col gap-3 transition-opacity',
                state.status === 'loading' && 'opacity-50'
              )}
            >
              <StatsBody
                report={report}
                hours={hours}
                projects={projects}
                github={github}
                filter={nav.project}
                view={live.view}
                now={live.now}
              />
            </div>
          )}
        </div>
      </div>
      <SessionSplit />
    </div>
  )
}
