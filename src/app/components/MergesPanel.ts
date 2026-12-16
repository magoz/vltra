import type { MergesItem, MergesStatus } from '#domain/Merges'
import {
  itemFigures,
  itemTitle,
  metaParts,
  runnerClasses,
  runnerParts,
  runnersFigure,
  slotParts,
  slotsFigure,
  stageLegend,
  stateText,
  mergesSections,
  minterNote,
  historyNote,
  isStuck,
  runCompleted,
  stageWords,
  stuckHint,
  unreadableNote,
  waitingForSlot
} from '#domain/MergesView'
import type { StageStatus } from '#domain/MergesView'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { cn } from '../kit/ClassNames.ts'
import {
  ColumnHeads,
  columns,
  figureCell,
  Legend,
  panelLinkClass,
  sectionLabel,
  sectionRule,
  StackBar,
  TitleRow
} from './HostPanel.ts'

// The Merges popover's body (the phone's sheet draws the same), a sibling of the host panel's: its
// bar blocks (SLOTS, RUNNERS) with their legends, its column heads (SLOTS · DONE · AGE), its bold
// groups with a meta line, its quiet 11px sections; its pieces are HostPanel's own.

/** A figure under the column heads: the first in ink, the others muted. */
const Figures = <M>(
  h: Html.H<M>,
  figures: {
    readonly slots?: string | undefined
    readonly done?: string | undefined
    readonly age?: string | undefined
  }
) => [
  h.span.class(cn(figureCell, 'font-medium')).children(figures.slots ?? null),
  h.span.class(cn(figureCell, 'text-muted-foreground font-normal')).children(figures.done ?? null),
  h.span.class(cn(figureCell, 'text-muted-foreground font-normal')).children(figures.age ?? null)
]

/** An item's title, linked to its pull request or its run on GitHub; muted text inks on hover. */
const ItemLink = <M>(h: Html.H<M>, item: MergesItem, className?: string) => {
  const text = itemTitle(item)

  return item.url === undefined
    ? h.span.attr('title', item.title).class(cn('truncate', className)).children(text)
    : h.a
        .attrs({ href: item.url, target: '_blank', rel: 'noreferrer', title: item.title })
        .class(cn(panelLinkClass, className))
        .children(text)
}

/** A stage square's look: ink running, grey done, an outline not started, red failed. */
const squareClass: Readonly<Record<StageStatus, string>> = {
  running: 'bg-foreground',
  done: 'bg-(--chart-3)',
  waiting: 'border border-(--chart-3)',
  failed: 'bg-destructive'
}

const stageText: Readonly<Record<StageStatus, string | undefined>> = {
  running: 'text-foreground',
  done: undefined,
  waiting: undefined,
  failed: 'text-destructive'
}

/** A run's jobs as squares in the legend's style, two lines at most; the skipped counted. */
const Stages = <M>(h: Html.H<M>, item: MergesItem, className: string) => {
  // A merge with no run yet: its gate workflow's stages, all not started.
  const run =
    item.run ?? (item.stages === undefined ? undefined : { jobs: [], stages: item.stages })

  if (run === undefined) return null

  const { stages, skipped, notRun } = stageLegend(run, runCompleted(item))

  if (stages.length === 0 && skipped === 0 && notRun === 0) return null

  return h.p
    .attr('aria-label', 'Stages')
    .class(
      cn(
        'flex max-h-[3em] flex-wrap gap-x-3 overflow-hidden text-[10.5px] leading-normal',
        className
      )
    )
    .children(
      stages.map(stage =>
        h.span
          .key(stage.key)
          .attr('data-stage', stage.status)
          .class(cn('whitespace-nowrap', stageText[stage.status]))
          .children(
            h.i
              .attr('aria-hidden', 'true')
              .class(
                cn('mr-1 box-border inline-block size-2 align-[-0.05em]', squareClass[stage.status])
              ),
            stage.name,
            h.span.class('sr-only').children(`: ${stageWords[stage.status]}`)
          )
      ),
      skipped > 0 &&
        h.span.key('skipped').class('whitespace-nowrap opacity-70').children(`+${skipped} skipped`),
      notRun > 0 &&
        h.span.key('not-run').class('whitespace-nowrap opacity-70').children(`+${notRun} not run`)
    )
}

/**
 * A failed or requeued merge's history note (`historyNote`), a quiet line a hover or the focus on
 * its row shows (read by a screen reader all along).
 */
const HistoryLine = <M>(h: Html.H<M>, item: MergesItem, now: number, className: string) => {
  const note = historyNote(item, now)

  // `sr-only` until shown (a screen reader reads it all along; one that prunes zero-size boxes
  // still finds it); the padding on a wrapper, as `not-sr-only` resets its element's.
  return note === undefined
    ? null
    : h.div
        .class(cn('text-muted-foreground text-[11px]', className))
        .children(
          h.p
            .attr('title', note)
            .class('sr-only group-focus-within:not-sr-only group-hover:not-sr-only')
            .children(note)
        )
}

/**
 * A group, something merging: the title row (`#850 kit lows…`, its slots, done, age), the meta
 * line (`o-o · merge · testing · then checks › land…`), the stages.
 */
const GroupBlock = <M>(h: Html.H<M>, item: MergesItem, now: number) => {
  const meta = metaParts(item, now)

  return h.li
    .key(item.key)
    .class('group')
    .children(
      h.p
        .class(cn(columns, 'text-[12.5px] font-semibold'))
        .children(ItemLink(h, item), Figures(h, itemFigures(item, now))),
      h.p
        .class(
          cn(
            'text-muted-foreground text-[11px]',
            // The required checks it waits for, each with its state: whole, wrapped.
            item.state === 'waiting-required' ? 'whitespace-normal' : 'truncate'
          )
        )
        .children(
          meta.lead,
          h.span.class('text-foreground').children(meta.state),
          meta.tail === undefined ? null : ` · ${meta.tail}`
        ),
      HistoryLine(h, item, now, ''),
      Stages(h, item, 'mt-0.5 pl-3')
    )
}

/**
 * A quiet row: its title and state word (`· waiting for a slot`; a failure's and a stuck gate
 * run's in red), its age; a failure's cause or a stuck run's hint on a line under it, its jobs'
 * squares when it has any.
 */
const QuietRow = <M>(h: Html.H<M>, item: MergesItem, now: number) =>
  h.li
    .key(item.key)
    .class('group text-[11px]')
    .children(
      h.div.class(columns).children(
        // The title gives way; the state word stays whole.
        h.span
          .class('flex min-w-0 items-baseline pl-3')
          .children(
            ItemLink(h, item, 'min-w-0'),
            h.span
              .class('shrink-0 whitespace-pre')
              .children(
                ' · ',
                h.span
                  .class(
                    item.state === 'failed' || isStuck(item)
                      ? 'text-destructive'
                      : 'text-foreground'
                  )
                  .children(stateText(item))
              )
          ),
        Figures(h, { age: itemFigures(item, now).age })
      ),
      item.state === 'failed' && item.cause !== undefined
        ? h.p.attr('title', item.cause).class('truncate pl-6').children(item.cause)
        : null,
      isStuck(item)
        ? h.p
            .attrs({
              title: stuckHint,
              // merge-queue's note in the history line says it already: read once.
              'aria-hidden': historyNote(item, now) === undefined ? undefined : 'true'
            })
            .class('truncate pl-6')
            .children(stuckHint)
        : null,
      HistoryLine(h, item, now, 'pl-6'),
      item.state === 'failed' || isStuck(item) ? null : Stages(h, item, 'pl-6 opacity-75')
    )

/** A quiet section: its label and count over its rows (`WAITING 2`, `MERGED · LAST HOUR 5`). */
const QuietSection = <M>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly count: number
    readonly items: ReadonlyArray<MergesItem>
    readonly more: number
    readonly now: number
  }
) =>
  h.section
    .attr('aria-label', options.label)
    .class('text-muted-foreground mt-2.5')
    .children(
      h.p
        .class(cn(columns, 'text-[11px]'))
        .children(
          h.span.class(sectionLabel).children(options.label),
          Figures(h, { age: String(options.count) })
        ),
      h.ul.children(options.items.map(item => QuietRow(h, item, options.now))),
      options.more > 0 && h.p.class('mt-1 text-[11px]').children(`${options.more} more`)
    )

/**
 * SLOTS (by run) and RUNNERS (the listener's heavy, light and tail, else the minter's full and
 * light), each a title row, a bar and its legend.
 */
const Bars = <M>(h: Html.H<M>, status: MergesStatus) => {
  const { slots } = status

  if (slots === undefined) return null

  const bySlot = slotParts(status, slots)
  const classes = runnerClasses(status)

  const runners =
    classes === undefined
      ? undefined
      : { ...runnersFigure(classes, waitingForSlot(status)), ...runnerParts(classes) }

  return h.section
    .attr('aria-label', 'Box')
    .class('shrink-0')
    .children(
      TitleRow(h, 'Slots', slotsFigure(slots), ' · a job each'),
      StackBar(h, 'Slots by run', bySlot.parts),
      Legend(h, bySlot.legend, value => String(value)),
      status.history !== undefined &&
        h.p
          .class('text-muted-foreground mt-2 text-[11px] tabular-nums')
          .children(
            `Last ${status.history.jobs} jobs · ${status.history.meanWaitSeconds}s avg wait · ~${status.history.hostedMinutes} hosted min saved`,
            status.history.apiCachePercent === undefined
              ? null
              : ` · ${status.history.apiCachePercent}% API cache hits`
          ),
      runners !== undefined &&
        h.div.class(sectionRule).children(
          TitleRow(h, 'Runners', runners.figure, runners.note),
          StackBar(h, 'Runners by queue', runners.parts),
          Legend(h, runners.legend, (_value, entry) => entry.figure)
        )
    )
}

/**
 * The popover's body (the phone's sheet too; the header, `Merges` and its facts, is theirs): the
 * bar blocks, then the one list under SLOTS · DONE · AGE, top to bottom: what is merging (the
 * groups), WAITING in the queue's order, then what ended: FAILED (a cause line each) and MERGED ·
 * LAST HOUR (three, then `N more`).
 */
export const MergesPanel = <M>(
  h: Html.H<M>,
  status: MergesStatus,
  options: {
    readonly now: number
    readonly className?: string
    /** A line above everything (the sheet's listener warning). */
    readonly before?: View.Input<M>
  }
) => {
  const { now } = options
  const sections = mergesSections(status, now)

  const empty =
    sections.groups.length === 0 &&
    sections.waiting.length === 0 &&
    sections.failed.length === 0 &&
    sections.mergedCount === 0

  const notes = [minterNote(status), unreadableNote(status)].filter(note => note !== undefined)

  return h.div.class(cn('flex flex-col whitespace-normal', options.className)).children(
    options.before,
    // The box's queue gone old, items left out: a quiet line each, above the bars.
    notes.map(note =>
      h.p.key(note).class('text-muted-foreground pb-2 text-[11px] leading-none').children(note)
    ),
    Bars(h, status),
    h.div.class(cn(status.slots !== undefined && 'border-hairline mt-2 border-t')).children(
      empty
        ? h.p
            .class('text-muted-foreground pt-2 text-[11px]')
            .children('Nothing running, waiting, failed or merged this hour')
        : [
            h.div.class('pt-2 pb-1.5').children(ColumnHeads(h, ['Slots', 'Done', 'Age'])),
            sections.groups.length > 0 &&
              h.ul
                .attr('aria-label', 'Running')
                .class('flex flex-col gap-2.5')
                .children(sections.groups.map(item => GroupBlock(h, item, now))),
            sections.waiting.length > 0 &&
              QuietSection(h, {
                label: 'Waiting',
                count: sections.waiting.length,
                items: sections.waiting,
                more: 0,
                now
              }),
            sections.failed.length > 0 &&
              QuietSection(h, {
                label: 'Failed',
                count: sections.failed.length,
                items: sections.failed,
                more: 0,
                now
              }),
            sections.mergedCount > 0 &&
              QuietSection(h, {
                label: 'Merged · last hour',
                count: sections.mergedCount,
                items: sections.merged,
                more: sections.more,
                now
              })
          ]
    )
  )
}
