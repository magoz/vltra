import type {
  CiFailure,
  CiJob,
  CiJobState,
  CiPressure,
  CiRun,
  CiSummary,
  GateEntry,
  MergeQueue
} from '#domain/Ci'
import {
  boxLine,
  failureLines,
  gateStateText,
  isPressed,
  jobLabel,
  pressureLimits,
  pressureWindows,
  queueView,
  repoName,
  runElapsed,
  runPlace,
  runTitle,
  spanText,
  staleText
} from '#domain/CiView'
import { clockText, memoryText } from '#domain/HostView'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'
import { panelLinkClass, sectionLabel, sectionRule } from './HostPanel.ts'

// The CI popover's body (the phone's sheet draws the same), in the host panel's look: its header,
// its section labels and hairlines, its row sizes and colours, its links (`HostPanel.ts`). No
// boxes, no pills: a job is a glyph and its name, muted unless it runs or failed.

/** The jobs' glyphs, 12 × 12, in `currentColor`. */
type Glyph = 'ok' | 'bad' | 'run' | 'queued' | 'skip'

const GlyphStrokes = <M>(h: Html.H<M>, glyph: Glyph) => {
  switch (glyph) {
    case 'ok':
      return h.path.attrs({ d: 'M2.5 6.5 5 9l4.5-5.5', fill: 'none', 'stroke-width': '1.5' })
    case 'bad':
      return h.path.attrs({ d: 'M3.5 3.5l5 5m0-5-5 5', fill: 'none', 'stroke-width': '1.5' })
    case 'run':
      return [
        h.circle
          .key('track')
          .attrs({ cx: '6', cy: '6', r: '4', fill: 'none', 'stroke-opacity': '.35' }),
        h.path.key('arc').attrs({ d: 'M6 2a4 4 0 0 1 4 4', fill: 'none' })
      ]
    case 'queued':
      return h.circle.attrs({
        cx: '6',
        cy: '6',
        r: '3.75',
        fill: 'none',
        'stroke-dasharray': '2 1.6'
      })
    case 'skip':
      return h.path.attrs({ d: 'M3 6h6', fill: 'none' })
  }
}

/** A decorative glyph (`aria-hidden`); the text beside it says what it stands for. */
const CiGlyph = <M>(h: Html.H<M>, glyph: Glyph) =>
  h.svg
    .attrs({
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: '0 0 12 12',
      stroke: 'currentColor',
      'stroke-width': '1.25',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    })
    .class('mr-1 inline-block size-2.5 shrink-0 align-[-0.05em]')
    .children(GlyphStrokes(h, glyph))

const jobGlyph: Readonly<Record<CiJobState, Glyph>> = {
  queued: 'queued',
  running: 'run',
  success: 'ok',
  failure: 'bad',
  cancelled: 'skip',
  skipped: 'skip'
}

/** Ink while it runs, red when it failed, muted otherwise (passed, waiting, skipped). */
const jobTone: Readonly<Record<CiJobState, string | undefined>> = {
  queued: undefined,
  running: 'text-foreground',
  success: undefined,
  failure: 'text-destructive',
  cancelled: undefined,
  skipped: undefined
}

/** A run's jobs on one wrapping line, a glyph and the short name each (the full name on hover). */
const Jobs = <M>(h: Html.H<M>, jobs: ReadonlyArray<CiJob>) =>
  h.ul
    .attr('aria-label', 'Jobs')
    .class('text-muted-foreground flex flex-wrap gap-x-3 pl-3 text-[11px] leading-[1.45]')
    .children(
      jobs.map((job, index) =>
        h.li
          .key(String(index))
          .attrs({ title: `${job.name}: ${job.state}`, 'data-state': job.state })
          .class(cn('whitespace-nowrap', jobTone[job.state]))
          .children(
            CiGlyph(h, jobGlyph[job.state]),
            jobLabel(job.name),
            h.span.class('sr-only').children(` ${job.state}`)
          )
      )
    )

/** A row: what it is on the left, a figure on the right (tabular), as the host panel's rows. */
const row = 'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 leading-normal'

const figure = 'text-right whitespace-nowrap tabular-nums'

/**
 * A section: its label (`RUNNING`) and a figure on its right, as the host panel's title rows,
 * then its rows; a hairline before it unless it comes first.
 */
const Section = <M>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly aside?: View.Input<M>
    readonly first: boolean
    readonly rows: View.Input<M>
  }
) =>
  h.section
    .attr('aria-label', options.label)
    .class(options.first ? 'pt-2' : sectionRule)
    .children(
      h.p
        .class('mb-1 flex items-baseline justify-between gap-3 leading-none')
        .children(
          h.span.class(sectionLabel).children(options.label),
          h.span
            .class('text-muted-foreground min-w-0 truncate text-[11px] tabular-nums')
            .children(options.aside)
        ),
      options.rows
    )

/** A link's muted part: inked with the rest of the link on hover, as a muted link is. */
const mutedInLink = 'text-muted-foreground group-hover:text-foreground font-normal'

/** `o-o gate/pr-820`, linked to the run on GitHub; the title after it, muted, giving way first. */
const RunName = <M>(h: Html.H<M>, run: CiRun, className: string) =>
  h.a
    .attrs({
      href: run.url,
      target: '_blank',
      rel: 'noreferrer',
      title: `${run.repo} ${runPlace(run)}: ${runTitle(run)}`
    })
    .class(cn(panelLinkClass, 'group', className))
    .children(
      `${repoName(run.repo)} ${runPlace(run)}`,
      run.class === 'light' && h.span.class(mutedInLink).children(' · light'),
      h.span.class(mutedInLink).children(` · ${runTitle(run)}`)
    )

/** An admitted run: its name and time (since its first box job), then its jobs. */
const RunningRow = <M>(h: Html.H<M>, run: CiRun, now: number) =>
  h.li
    .key(`${run.repo}#${run.id}`)
    .class('mt-1 first:mt-0')
    .children(
      h.p
        .class(cn(row, 'text-[12.5px] font-semibold'))
        .children(
          RunName(h, run, 'block'),
          h.span.class(cn(figure, 'font-medium')).children(runElapsed(run, now))
        ),
      run.jobs.length > 0 && Jobs(h, run.jobs)
    )

/** A waiting run: a muted row as the host panel's idle ones, indented, how long it waited. */
const WaitingRow = <M>(h: Html.H<M>, run: CiRun, now: number) =>
  h.li
    .key(`${run.repo}#${run.id}`)
    .class(cn(row, 'text-muted-foreground text-[11px]'))
    .children(
      h.a
        .attrs({
          href: run.url,
          target: '_blank',
          rel: 'noreferrer',
          title: `${run.repo} ${runPlace(run)}: ${runTitle(run)}`
        })
        .class(cn(panelLinkClass, 'block pl-3'))
        .children(
          `${repoName(run.repo)} ${runPlace(run)}`,
          run.class === 'light' ? ' · light' : '',
          ` · ${runTitle(run)}`
        ),
      h.span.class(figure).children(spanText(now - run.startedAt))
    )

/** A pull request's stage, as text: ink while going, red when it failed, muted once ended. */
const stageTone: Readonly<Record<GateEntry['outcome'], string>> = {
  active: 'text-foreground',
  failed: 'text-destructive',
  passed: 'text-muted-foreground',
  stopped: 'text-muted-foreground'
}

/** o-o's merge queue: the next three with their stage, then the rest by number. */
const QueueSection = <M>(h: Html.H<M>, queue: MergeQueue, now: number) => {
  const view = queueView(queue)

  return Section(h, {
    label: `${repoName(queue.repo)} merge queue`,
    aside: `${view.count} ${view.count === 1 ? 'PR' : 'PRs'}`,
    first: false,
    rows: [
      h.ul.key('rows').children(
        view.shown.map(entry =>
          h.li
            .key(String(entry.pr))
            .attr('title', entry.detail)
            .class(cn(row, 'text-muted-foreground text-[11px]'))
            .children(
              h.span
                .class('min-w-0 truncate pl-3')
                .children(`#${entry.pr}`, entry.title === undefined ? null : ` ${entry.title}`),
              h.span
                .attrs({ 'data-stage': entry.stage, 'data-outcome': entry.outcome })
                .class(cn(figure, stageTone[entry.outcome]))
                .children(gateStateText(entry, now))
            )
        )
      ),
      view.moreText !== undefined &&
        h.p
          .key('more')
          .class('text-muted-foreground truncate pl-3 text-[11px]')
          .children(view.moreText)
    ]
  })
}

/** A pressure row: `cpu` and its three windows, red past the load rule. */
const PressureRow = <M>(
  h: Html.H<M>,
  label: string,
  pressure: CiPressure | undefined,
  limit: number
) =>
  pressure !== undefined &&
  h.li
    .key(label)
    .attr('title', `${label} pressure, some: the last 10 s · 1 min · 5 min`)
    .class(cn(row, 'text-[11px]'))
    .children(
      h.span.class('pl-3').children(label),
      h.span
        .class(cn(figure, isPressed(pressure, limit) ? 'text-destructive' : 'text-foreground'))
        .children(pressureWindows(pressure))
    )

/** The latest failure: the run and its failing job, then the test and message when known. */
const FailureSection = <M>(h: Html.H<M>, failure: CiFailure) => {
  const lines = failureLines(failure)

  return Section(h, {
    label: 'Last failure',
    aside: clockText(failure.at),
    first: false,
    rows: [
      h.p
        .key('run')
        .class('text-[12.5px] leading-normal font-semibold')
        .children(
          h.a
            .attrs({ href: failure.url, target: '_blank', rel: 'noreferrer' })
            .class(cn(panelLinkClass, 'group block'))
            .children(
              `${repoName(failure.repo)} ${runPlace(failure)}`,
              h.span.class(mutedInLink).children(` · ${failure.title}`)
            )
        ),
      h.div
        .key('why')
        .class('pl-3 text-[11px] leading-normal [overflow-wrap:anywhere]')
        .children(
          h.p.class('text-destructive').children(lines.job),
          lines.cause !== undefined && h.p.children(lines.cause),
          lines.message !== undefined && h.p.class('text-muted-foreground').children(lines.message)
        )
    ]
  })
}

/** The header's facts beside `CI`: `slots 9/16 · full 2/2 · light 1/1`. */
export const CiFacts = (ci: CiSummary) => boxLine(ci)

/**
 * The popover's body (the phone's sheet too; the header, `CI` and its facts, is theirs): a note
 * when the minter's answers are old, then Running (each admitted run, its time and jobs), Waiting
 * (oldest first, how long each waited), o-o's merge queue (the next three and how many), the box's
 * pressure and swap, and the latest failure (its job and why).
 */
export const CiPanel = <M>(
  h: Html.H<M>,
  ci: CiSummary,
  options: { readonly className?: string } = {}
) => {
  const now = ci.at
  const stale = staleText(ci)
  const queue = ci.mergeQueue
  const failure = ci.latestFailure

  return h.div.class(cn('flex flex-col whitespace-normal', options.className)).children(
    stale !== undefined &&
      h.p.class('text-muted-foreground pt-2 text-[11px] leading-none').children(stale),
    Section(h, {
      label: 'Running',
      aside: h.span.class('text-foreground').children(String(ci.running.length)),
      first: true,
      rows:
        ci.running.length === 0
          ? h.p.class('text-muted-foreground text-[11px]').children('Nothing running')
          : h.ul
              .attr('aria-label', 'Running runs')
              .children(ci.running.map(run => RunningRow(h, run, now)))
    }),
    ci.waiting.length > 0 &&
      Section(h, {
        label: 'Waiting',
        aside: [
          h.span.class('text-foreground').children(String(ci.waiting.length)),
          ' · oldest first'
        ],
        first: false,
        rows: h.ul
          .attr('aria-label', 'Waiting runs')
          .children(ci.waiting.map(run => WaitingRow(h, run, now)))
      }),
    queue !== undefined && queue.entries.length > 0 && QueueSection(h, queue, now),
    Section(h, {
      label: 'Box',
      aside: 'pressure 10s · 1m · 5m',
      first: false,
      rows: h.ul.class('text-muted-foreground').children(
        PressureRow(h, 'cpu', ci.box.cpu, pressureLimits.cpu),
        PressureRow(h, 'memory', ci.box.memory, pressureLimits.memory),
        ci.box.swap !== undefined &&
          h.li
            .key('swap')
            .class(cn(row, 'text-[11px]'))
            .children(
              h.span.class('pl-3').children('swap'),
              h.span.class(cn(figure, 'text-foreground')).children(memoryText(ci.box.swap.used))
            )
      )
    }),
    failure !== undefined && FailureSection(h, failure)
  )
}
