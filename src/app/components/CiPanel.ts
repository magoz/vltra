import type {
  CiFailure,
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
import type { CiReading } from '#domain/CiView'
import { clockText, memoryText } from '#domain/HostView'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'

// The CI indicator's reading and its popover's body (the phone's sheet draws the same), from
// `GET /api/vltra/ci`: the prototype's variant D3 ("running · waiting") in Vltra's look, ink for
// running, red only for failures.

/** The indicator's and the chips' glyphs, 12 × 12, in `currentColor`. */
type Glyph = 'play' | 'clock' | 'bad' | 'ok' | 'run' | 'queued' | 'skip'

const GlyphStrokes = <M>(h: Html.H<M>, glyph: Glyph) => {
  switch (glyph) {
    case 'play':
      return h.path.attrs({ d: 'M4 2.75 9 6l-5 3.25z', fill: 'currentColor' })
    case 'clock':
      return [
        h.circle.key('face').attrs({ cx: '6', cy: '6', r: '4.25', fill: 'none' }),
        h.path.key('hands').attrs({ d: 'M6 3.75V6l1.5 1', fill: 'none' })
      ]
    case 'bad':
      return h.path.attrs({ d: 'M3.5 3.5l5 5m0-5-5 5', fill: 'none', 'stroke-width': '1.5' })
    case 'ok':
      return h.path.attrs({ d: 'M2.5 6.5 5 9l4.5-5.5', fill: 'none', 'stroke-width': '1.5' })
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
export const CiGlyph = <M>(h: Html.H<M>, glyph: Glyph, className?: string) =>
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
    .class(cn('size-3 shrink-0', className))
    .children(GlyphStrokes(h, glyph))

/**
 * The reading (variant D3), segments in one hairline box: `CI`, then `▶ 2` running (ink, bold)
 * and `◷ 3` waiting, and a red `✕` while the latest finished run failed. Quiet (nothing runs or
 * waits): `CI` alone, dimmed, the mark kept.
 */
export const CiReadingView = <M>(h: Html.H<M>, reading: CiReading) =>
  h.span
    .attr('data-quiet', String(reading.quiet))
    .class(
      cn(
        'inline-flex h-[22px] items-stretch overflow-hidden rounded-md border text-xs leading-none',
        reading.quiet ? 'border-hairline text-muted-foreground' : 'text-foreground'
      )
    )
    .children(
      h.span.class('text-muted-foreground flex items-center px-1.5 font-medium').children('CI'),
      !reading.quiet && [
        h.span
          .key('running')
          .attr('data-segment', 'running')
          .class('flex items-center gap-1 border-l px-1.5 font-semibold tabular-nums')
          .children(CiGlyph(h, 'play', 'size-2.5'), String(reading.running)),
        h.span
          .key('waiting')
          .attr('data-segment', 'waiting')
          .class('flex items-center gap-1 border-l px-1.5 font-semibold tabular-nums')
          .children(
            CiGlyph(h, 'clock', 'text-muted-foreground size-[11px]'),
            String(reading.waiting)
          )
      ],
      reading.failed &&
        h.span
          .key('failed')
          .attr('data-segment', 'failed')
          .class('text-destructive flex items-center border-l px-1')
          .children(CiGlyph(h, 'bad'))
    )

const chipGlyph: Readonly<Record<CiJobState, Glyph>> = {
  queued: 'queued',
  running: 'run',
  success: 'ok',
  failure: 'bad',
  cancelled: 'skip',
  skipped: 'skip'
}

/** A job's chip: its state's glyph and its short name (the full one in its title). */
const JobChip = <M>(h: Html.H<M>, key: string, name: string, state: CiJobState) =>
  h.li
    .key(key)
    .attrs({ title: `${name}: ${state}`, 'data-state': state })
    .class(
      cn(
        'inline-flex h-[19px] items-center gap-1 rounded-md border px-1.5 text-[11px] whitespace-nowrap',
        state === 'running' && 'border-foreground/50',
        state === 'failure' && 'border-destructive/60',
        (state === 'queued' || state === 'skipped' || state === 'cancelled') &&
          'text-muted-foreground'
      )
    )
    .children(
      CiGlyph(
        h,
        chipGlyph[state],
        cn(
          'size-2.5',
          state === 'failure' ? 'text-destructive' : state !== 'running' && 'text-muted-foreground'
        )
      ),
      h.span.children(jobLabel(name)),
      h.span.class('sr-only').children(` ${state}`)
    )

/** A section of the popover: its muted label row (a figure on its right), then its rows. */
const Section = <M>(h: Html.H<M>, label: string, aside: string | undefined, rows: View.Input<M>) =>
  h.section
    .attr('aria-label', label)
    .class('border-hairline border-t px-3 pt-2 pb-2.5')
    .children(
      h.h3
        .class('text-muted-foreground mb-1 flex items-center justify-between gap-2 text-[11px]')
        .children(h.span.children(label), aside !== undefined && h.span.children(aside)),
      rows
    )

/** A run's name links to it on GitHub: never underlined but on hover and the keyboard's focus. */
const linkClass =
  'flex min-w-0 items-baseline gap-1 outline-none hover:underline focus-visible:underline'

/**
 * `o-o gate/pr-820 · #820 Schedules`: the repository, its place, `light` for a light run (a pull
 * request has one of each), the title giving way first.
 */
const RunName = <M>(h: Html.H<M>, run: CiRun) =>
  h.a
    .attrs({
      href: run.url,
      target: '_blank',
      rel: 'noreferrer',
      title: `${run.repo}: ${run.title}`
    })
    .class(linkClass)
    .children(
      h.span.class('shrink-0 font-medium').children(repoName(run.repo)),
      h.span.class('shrink-0').children(runPlace(run)),
      run.class === 'light' &&
        h.span
          .attr('title', 'a light run (box-light)')
          .class('text-muted-foreground shrink-0 rounded-md border px-1 text-[10px] leading-3.5')
          .children('light'),
      h.span.class('text-muted-foreground min-w-0 truncate').children(`· ${runTitle(run)}`)
    )

const RunningRow = <M>(h: Html.H<M>, run: CiRun, now: number) =>
  h.li
    .key(`${run.repo}#${run.id}`)
    .class('py-1')
    .children(
      h.div
        .class('flex items-baseline gap-2')
        .children(
          RunName(h, run),
          h.span.class('ml-auto shrink-0 font-medium tabular-nums').children(runElapsed(run, now))
        ),
      run.jobs.length > 0 &&
        h.ul
          .attr('aria-label', 'Jobs')
          .class('mt-1 flex flex-wrap gap-1')
          .children(run.jobs.map((job, index) => JobChip(h, String(index), job.name, job.state)))
    )

/** A numbered row: its place in the queue, what it is, then a figure on the right. */
const NumberedRow = <M>(
  h: Html.H<M>,
  key: string,
  index: number,
  body: View.Input<M>,
  figure: View.Input<M>
) =>
  h.li
    .key(key)
    .class('grid grid-cols-[14px_minmax(0,1fr)_auto] items-baseline gap-2 py-[3px]')
    .children(
      h.span.class('text-muted-foreground tabular-nums').children(String(index + 1)),
      h.span.class('min-w-0').children(body),
      h.span.class('shrink-0 tabular-nums').children(figure)
    )

/** The gate's stage of one pull request, as a pill: ink while going, red when it failed. */
const StagePill = <M>(h: Html.H<M>, entry: GateEntry, now: number) =>
  h.span
    .attrs({ 'data-stage': entry.stage, 'data-outcome': entry.outcome })
    .class(
      cn(
        'inline-block rounded-md border px-1.5 text-[11px] leading-4 whitespace-nowrap',
        entry.outcome === 'active' && 'border-foreground/50',
        entry.outcome === 'failed' && 'border-destructive/60 text-destructive',
        (entry.outcome === 'passed' || entry.outcome === 'stopped') && 'text-muted-foreground'
      )
    )
    .children(gateStateText(entry, now))

const PressureFigure = <M>(
  h: Html.H<M>,
  label: string,
  pressure: CiPressure | undefined,
  limit: number
) =>
  pressure !== undefined &&
  h.span
    .key(label)
    .attr('title', `${label} pressure, some: the last 10 s · 1 min · 5 min`)
    .class('whitespace-nowrap')
    .children(
      `${label} `,
      h.span
        .class(cn(isPressed(pressure, limit) ? 'text-destructive' : 'text-foreground'))
        .children(pressureWindows(pressure))
    )

/** o-o's merge queue: the next three with their stage, then `+N more`. */
const QueueSection = <M>(h: Html.H<M>, queue: MergeQueue, now: number) => {
  const view = queueView(queue)

  return Section(
    h,
    `Merge queue · ${repoName(queue.repo)}`,
    `${view.count} ${view.count === 1 ? 'PR' : 'PRs'}`,
    [
      h.ul
        .key('rows')
        .attr('aria-label', 'Merge queue')
        .children(
          view.shown.map((entry, index) =>
            NumberedRow(
              h,
              String(entry.pr),
              index,
              h.span
                .class('flex min-w-0 items-baseline gap-1')
                .attr('title', entry.detail)
                .children(
                  h.span.class('shrink-0').children(`#${entry.pr}`),
                  entry.title !== undefined &&
                    h.span.class('min-w-0 truncate').children(entry.title)
                ),
              StagePill(h, entry, now)
            )
          )
        ),
      view.moreText !== undefined &&
        h.p
          .key('more')
          .class('text-muted-foreground truncate pt-1 pl-[22px]')
          .children(view.moreText)
    ]
  )
}

/** The latest failure: the run, its failing job, then the test line and message when known. */
const FailureSection = <M>(h: Html.H<M>, failure: CiFailure) => {
  const lines = failureLines(failure)

  return Section(
    h,
    `Last failure · ${clockText(failure.at)}`,
    undefined,
    h.div.class('grid grid-cols-[14px_minmax(0,1fr)] gap-x-1.5').children(
      h.span.class('text-destructive pt-0.5').children(CiGlyph(h, 'bad')),
      h.div.class('min-w-0').children(
        h.a
          .attrs({ href: failure.url, target: '_blank', rel: 'noreferrer' })
          .class(linkClass)
          .children(
            h.span.class('shrink-0 font-medium').children(repoName(failure.repo)),
            h.span.class('shrink-0').children(runPlace(failure)),
            h.span.class('text-muted-foreground min-w-0 truncate').children(`· ${lines.job}`)
          ),
        lines.cause !== undefined &&
          h.p.class('mt-0.5 [overflow-wrap:anywhere]').children(lines.cause),
        lines.message !== undefined &&
          h.p.class('text-muted-foreground [overflow-wrap:anywhere]').children(lines.message)
      )
    )
  )
}

/**
 * The popover's body (the phone's sheet too): the box line (`09:40 · slots 9/16 · full 2/2 ·
 * light 1/1`) unless `bare` (the sheet's header has it), then Running (each admitted run, its
 * time and job chips), Waiting (oldest first, how long each has waited), o-o's merge queue (the
 * next three and how many), the box's pressure and swap, and the latest failure (its job and why).
 */
export const CiPanel = <M>(
  h: Html.H<M>,
  ci: CiSummary,
  options: { readonly bare?: boolean; readonly className?: string } = {}
) => {
  const now = ci.at
  const stale = staleText(ci)
  const queue = ci.mergeQueue
  const failure = ci.latestFailure

  return h.div
    .class(cn('flex flex-col leading-[1.45] whitespace-normal', options.className))
    .children(
      !options.bare &&
        h.p
          .class('flex items-baseline justify-between gap-4 px-3 pt-2.5 pb-2 leading-none')
          .children(
            h.span.class('text-[13px] font-semibold').children('CI on box'),
            h.span
              .class('text-muted-foreground truncate text-[11px]')
              .children(`${clockText(ci.at)} · ${boxLine(ci)}`)
          ),
      stale !== undefined &&
        h.p
          .class('text-muted-foreground border-hairline border-t px-3 py-1.5 text-[11px]')
          .children(stale),
      Section(
        h,
        `Running · ${ci.running.length}`,
        undefined,
        ci.running.length === 0
          ? h.p.class('text-muted-foreground').children('Nothing running')
          : h.ul
              .attr('aria-label', 'Running runs')
              .children(ci.running.map(run => RunningRow(h, run, now)))
      ),
      ci.waiting.length > 0 &&
        Section(
          h,
          `Waiting · ${ci.waiting.length}`,
          'oldest first',
          h.ul
            .attr('aria-label', 'Waiting runs')
            .children(
              ci.waiting.map((run, index) =>
                NumberedRow(
                  h,
                  `${run.repo}#${run.id}`,
                  index,
                  RunName(h, run),
                  h.span.class('font-medium').children(spanText(now - run.startedAt))
                )
              )
            )
        ),
      queue !== undefined && queue.entries.length > 0 && QueueSection(h, queue, now),
      Section(
        h,
        'Box',
        'pressure some · 10s · 1m · 5m',
        h.p.class('text-muted-foreground flex flex-wrap gap-x-4 gap-y-0.5').children(
          PressureFigure(h, 'cpu', ci.box.cpu, pressureLimits.cpu),
          PressureFigure(h, 'mem', ci.box.memory, pressureLimits.memory),
          ci.box.swap !== undefined &&
            h.span
              .key('swap')
              .class('whitespace-nowrap')
              .children(
                'swap ',
                h.span.class('text-foreground').children(memoryText(ci.box.swap.used))
              )
        )
      ),
      failure !== undefined && FailureSection(h, failure)
    )
}
