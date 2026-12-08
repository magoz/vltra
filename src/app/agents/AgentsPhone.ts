import { sectionNames } from '#domain/AgentsCursor'
import { pendingLaunches, projectCounts } from '#domain/Board'
import type { AgentsSection, BoardRow } from '#domain/Board'
import { needYouCount, needYouText, showsWorking, workingDetail } from '#domain/CountLine'
import { shortcutLabel } from '#domain/Keymap'
import { canMarkDone, isWaiting } from '#domain/SessionState'
import { wakeAtText, wakeText } from '#domain/SnoozeTime'
import type { HostSummary, UsagePool, VltraCounts } from '#domain/Vltra'
import { servingText, sessionTitle, stuckText, waitText } from '#domain/VltraFormat'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { Logo } from '../components/Logo.ts'
import { labelClass } from '../components/MeterCells.ts'
import { ProjectFilter } from '../components/ProjectFilter.ts'
import { StateMarker } from '../components/StateMarker.ts'
import { UsageMeters } from '../components/UsageMeters.ts'
import { buttonClass } from '../kit/Button.ts'
import { cn } from '../kit/ClassNames.ts'
import { Icon } from '../kit/Icon.ts'
import { swipeContentClass, swipeGroupClass, swipeRowAttrs } from '../kit/Swipe.ts'
import { projectOf } from '../routes.ts'
import { ShellDef } from '../shell/ShellDef.ts'
import { ShellMessage } from '../shell/ShellModel.ts'
import type { ShellModel } from '../shell/ShellModel.ts'
import { filterOptions } from '../shell/ShellState.ts'
import type { ShellState } from '../shell/ShellState.ts'
import { Age, LaunchCard, RowLink, SwipeLabel, WorktreeLine } from './AgentRows.ts'
import type { RowContext } from './AgentRows.ts'
import { SectionRows } from './AgentsTab.ts'
import type { MergesRead } from '../components/MergesIndicator.ts'

// The Agents tab on the phone (the Next app's `agents-phone.tsx` and `needs-you-card.tsx`), one
// scrolling page: what needs you is the headline, then usage, the sessions that need you as
// cards, what is working, and Snoozed and Done as two tiles.

type H = Html.H<ShellMessage>

/** What the phone's home reads beyond the shell's state: the meters and the cards' answers. */
export type PhoneMeters = {
  readonly pools: ReadonlyArray<UsagePool>
  readonly host: HostSummary | undefined
  /** The box's merges, once read or failed (`merge-queue` unreachable): their meter column. */
  readonly merges: MergesRead | undefined
  /** A finished run's latest answer, once read (`''` without one). */
  readonly answer: (sessionID: string, idle: number | undefined) => string | undefined
}

/** A section's label row: the uppercase name (after a marker, when given), the count right. */
const SectionLabel = (h: H, name: string, marker?: View.Input<ShellMessage>, count?: number) =>
  h.h2
    .class('flex items-center justify-between px-4 pt-[22px] pb-2.5')
    .children(
      h.span
        .class(cn(labelClass, 'flex items-center gap-2'))
        .children(marker, h.span.class('text-foreground').children(name)),
      count !== undefined && h.span.class(cn(labelClass, 'tabular-nums')).children(String(count))
    )

/**
 * The headline: how many sessions need you, large and green (`2 need you`), or `Nothing needs
 * you`; under it the rest of the desktop's count line, flat (`3 working · 1 waiting · 2
 * subagents · 1 stuck`, every part only when any; stuck in red). Counts follow the filter.
 */
const StateBlock = (h: H, counts: VltraCounts) => {
  const needYou = needYouCount(counts)

  const parts = [
    showsWorking(counts) &&
      h.span.key('working').class('text-foreground').children(`${counts.working} working`),
    ...workingDetail(counts).map(part => h.span.key(part).children(part)),
    counts.stuck > 0 &&
      h.span.key('stuck').class('text-destructive').children(`${counts.stuck} stuck`)
  ].filter(part => part !== false)

  return h.section
    .attr('aria-label', 'State')
    .class('px-4 pt-[18px] pb-4')
    .children(
      needYou > 0
        ? h.p
            .class('flex items-baseline gap-3')
            .children(
              h.span
                .class(
                  'text-attention text-[52px] leading-[0.9] font-semibold tracking-[-0.04em] tabular-nums'
                )
                .children(String(needYou)),
              h.span
                .class('text-xl leading-none font-semibold tracking-[-0.01em]')
                .children(needYouText(needYou))
            )
        : h.p
            .class('text-2xl leading-none font-semibold tracking-[-0.01em]')
            .children('Nothing needs you'),
      parts.length > 0 &&
        h.p
          .attr('aria-label', 'Session counts')
          .class('text-muted-foreground mt-3 text-[13px] leading-[1.4]')
          .children(
            parts.flatMap((part, index) =>
              index === 0 ? [part] : [h.span.key(`separator-${index}`).children(' · '), part]
            )
          )
    )
}

/** The card's two actions: 38px tall, half the card each (one alone takes it all). */
const actionClass = 'relative z-10 h-[38px] flex-1 gap-2 text-[13px] md:h-[38px] md:text-[13px]'

/**
 * A session that needs you: a card with the marker, project and age; the title; for a finished
 * run its latest answer in two muted lines (`answer`, nothing while it loads or when it fails);
 * the worktree and its PR; then Done (green, the check) and Snooze. A blocked one keeps its
 * badge and has no actions: its ask is answered in the chat. Tapping the card opens the session;
 * a finger swipes it left for Done, right for the snooze picker.
 */
const NeedsYouCard = (h: H, context: RowContext, item: BoardRow, answer: string | undefined) => {
  const { row } = item
  const done = canMarkDone(row)
  const snoozable = row.state === 'finished'

  return h.li
    .key(row.id)
    .attrs({
      'data-session': row.id,
      'data-state': row.state,
      ...swipeRowAttrs(row.id, { left: done, right: snoozable })
    })
    .class(cn('relative shrink-0 overflow-hidden rounded-md', swipeGroupClass))
    .children(
      done && SwipeLabel(h, 'left', 'Done'),
      snoozable && SwipeLabel(h, 'right', 'Snooze'),
      h.div
        .class(
          cn(
            'bg-card relative flex flex-col rounded-md border px-3.5 py-3',
            (done || snoozable) && 'touch-pan-y',
            swipeContentClass
          )
        )
        .children(
          h.div
            .class('text-muted-foreground flex items-center gap-2 text-xs leading-none')
            .children(
              StateMarker(h, {
                state: row.state,
                failed: row.outcome === 'failed',
                waiting: isWaiting(row)
              }),
              h.span.class('min-w-0 flex-1 truncate').children(item.project),
              row.state === 'blocked' &&
                h.span
                  .class('border-attention text-attention shrink-0 border px-1 py-0.5')
                  .children('blocked'),
              Age(h, row, context.now)
            ),
          RowLink(
            h,
            context,
            row,
            'mt-[9px] mb-1.5 text-[15px] leading-[1.35] font-semibold tracking-[-0.01em] break-words'
          ),
          answer !== undefined &&
            answer !== '' &&
            h.p
              .class('text-muted-foreground line-clamp-2 text-[12.5px] leading-normal')
              .children(answer),
          WorktreeLine(h, item, context.launcherList, 'mt-2.5 text-[11.5px] leading-none'),
          row.gone &&
            h.p
              .class('mt-2.5 text-[11.5px]')
              .children(h.span.class('text-muted-foreground').children('folder deleted')),
          (done || snoozable) &&
            h.div.class('border-hairline mt-3 flex gap-2 border-t pt-3').children(
              done &&
                h.button
                  .attrs({ type: 'button', title: `Mark done (${context.doneKey})` })
                  .class(buttonClass({ variant: 'default', className: actionClass }))
                  .on('click', ShellMessage.ClickedDone({ sessionID: row.id }))
                  .children(Icon(h, 'check', 'size-4.5 [stroke-width:1.6]'), 'Done'),
              snoozable &&
                h.button
                  .attrs({ type: 'button', title: `Snooze (${context.snoozeKey})` })
                  .class(buttonClass({ variant: 'outline', className: actionClass }))
                  .on('click', ShellMessage.ClickedSnooze({ sessionID: row.id }))
                  .children('Snooze')
            )
        )
    )
}

/**
 * Under a working row's title: where it runs (`project · worktree`), then why it looks stuck (in
 * red) or what it waits on, the services it left running, and its subagents running now.
 */
const WorkingFacts = (h: H, item: BoardRow, now: number) => {
  const { row } = item
  const stuck = stuckText(row, now)
  const subagents = row.children.filter(child => child.running).length

  const parts = [
    item.project,
    item.worktree,
    stuck === undefined ? undefined : h.span.key('stuck').class('text-destructive').children(stuck),
    stuck === undefined ? waitText(row, now)?.text : undefined,
    servingText(row)?.text,
    subagents > 0 ? `${subagents} ${subagents === 1 ? 'subagent' : 'subagents'}` : undefined
  ].filter(part => part !== undefined)

  return h.span
    .class('text-muted-foreground col-start-2 col-end-4 truncate text-[11.5px] leading-[1.3]')
    .children(parts.flatMap((part, index) => (index === 0 ? [part] : [' · ', part])))
}

/** A working session, one line: marker, title, age; where it runs and what it waits on under it. */
const WorkingRow = (h: H, context: RowContext, item: BoardRow) => {
  const { row } = item

  return h.li
    .key(row.id)
    .attrs({ 'data-session': row.id, 'data-state': row.state })
    .class(
      'border-hairline active:bg-accent/40 relative grid grid-cols-[0.625rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b py-2.5'
    )
    .children(
      StateMarker(h, {
        state: row.state,
        failed: row.outcome === 'failed',
        waiting: isWaiting(row)
      }),
      RowLink(h, context, row, 'truncate text-[13.5px] leading-[1.35] font-medium'),
      h.span.class('text-muted-foreground text-xs leading-none').children(Age(h, row, context.now)),
      WorkingFacts(h, item, context.now)
    )
}

/** Snoozed or Done as a tile: label and `›`, the count, a muted line; a tap folds its list. */
const Tile = (
  h: H,
  section: Exclude<AgentsSection, 'working'>,
  count: number,
  line: string,
  open: boolean
) =>
  h.button
    .attrs({
      type: 'button',
      'aria-expanded': open ? 'true' : 'false',
      'aria-controls': 'agents-phone-section'
    })
    .class(
      'aria-expanded:border-foreground focus-visible:ring-ring/50 active:bg-accent/40 flex min-w-0 flex-col rounded-md border px-3 py-2.5 text-left outline-none focus-visible:ring-[3px]'
    )
    .on('click', ShellMessage.ClickedSection({ section }))
    .children(
      h.span.class(cn(labelClass, 'flex w-full justify-between')).children(
        h.span.children(sectionNames[section]),
        h.span
          .attr('aria-hidden', 'true')
          .class(cn('transition-transform', open && 'rotate-90'))
          .children('›')
      ),
      h.span.class('mt-2 text-lg leading-none font-semibold tabular-nums').children(String(count)),
      h.span
        .class('text-muted-foreground mt-1.5 w-full truncate text-[11px] leading-[1.3]')
        .children(line)
    )

/**
 * When nothing needs you and something is snoozed: what comes back first (`<title> wakes at 9:00
 * tomorrow, then 7 more snoozed.`), in a dashed box.
 */
const NextUp = (h: H, snoozed: ReadonlyArray<BoardRow>, now: number) => {
  const [first] = snoozed

  if (first?.row.snoozedUntil === undefined) return null

  const more = snoozed.length - 1

  return h.section
    .attr('aria-label', 'Next up')
    .children(
      SectionLabel(h, 'Next up'),
      h.p
        .class(
          'text-muted-foreground mx-4 rounded-md border border-dashed px-3 py-2.5 text-xs leading-[1.45]'
        )
        .children(
          h.span.class('text-foreground font-medium').children(sessionTitle(first.row)),
          ` wakes at ${wakeAtText(first.row.snoozedUntil, now)}`,
          more > 0 ? `, then ${more} more snoozed.` : '.'
        )
    )
}

/**
 * The phone's Agents home, top to bottom: the wordmark and a compact project filter; the state
 * (`StateBlock`); the usage meters (a tap opens every account, or the host panel); launches being
 * set up; the sessions that need you as cards (`NeedsYouCard`); Working, always shown; when
 * nothing needs you, the snooze that wakes first (`NextUp`); then Snoozed and Done as tiles, a tap
 * showing that section's rows under them (the desktop dock's open section).
 */
export const AgentsPhone = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, meters: PhoneMeters) => {
    const { view, list, now } = state

    if (view === undefined || list === undefined || now === undefined) {
      return h.div.attr('aria-busy', 'true').class('flex flex-col pb-6')
    }

    const project = projectOf(model.route)
    const counts = projectCounts(view, now, project)
    const launches = pendingLaunches(view.launches)
    const launchesNow = Math.max(now, model.launchesNow ?? now)
    const { needsYou, sections } = list
    const soonest = sections.snoozed[0]?.row.snoozedUntil
    const open = model.openSection
    const shown = open === 'snoozed' || open === 'handled' ? open : undefined

    const context: RowContext = {
      route: model.route,
      now,
      selected: state.selected,
      launcherList: state.launcherList,
      doneKey: shortcutLabel(state.keymap, 'done'),
      snoozeKey: shortcutLabel(state.keymap, 'snooze')
    }

    return h.div.class('flex flex-col pb-6').children(
      h.div.class('flex h-12 items-center justify-between gap-4 px-4').children(
        Logo(h, 'h-3.5'),
        ProjectFilter(h, {
          props: {
            value: project ?? null,
            options: filterOptions(view, project),
            open: model.filterOpen,
            compact: true
          },
          onEmit: {
            Picked: ({ project: picked }) => ShellMessage.PickedProjectFilter({ project: picked }),
            RequestedOpen: () => ShellMessage.RequestedOpenProjectFilter(),
            RequestedClose: () => ShellMessage.RequestedCloseProjectFilter()
          }
        })
      ),
      StateBlock(h, counts),
      UsageMeters(h, {
        pools: meters.pools,
        host: meters.host,
        now,
        openedUsage: ShellMessage.ClickedMeters({ sheet: 'usage' }),
        merges: meters.merges,
        openedHost: ShellMessage.ClickedMeters({ sheet: 'host' }),
        openedMerges: ShellMessage.ClickedMeters({ sheet: 'merges' }),
        className: 'mx-4 w-auto'
      }),
      launches.length > 0 &&
        h.section.attr('aria-label', 'Provisioning').children(
          SectionLabel(h, 'Provisioning', undefined, launches.length),
          h.ul
            .attr('aria-label', 'Launches')
            .class('flex flex-col border-t')
            .children(
              launches.map(launch =>
                LaunchCard(h, launch, launchesNow, model.dismissing.has(launch.id))
              )
            )
        ),
      needsYou.length > 0 &&
        h.section.attr('aria-label', 'Need you').children(
          SectionLabel(h, 'Needs you', StateMarker(h, { state: 'blocked' }), needsYou.length),
          h.ul
            .attr('aria-label', 'Sessions')
            .class('flex flex-col gap-2.5 px-4')
            .children(
              needsYou.map(item =>
                NeedsYouCard(
                  h,
                  context,
                  item,
                  item.row.state === 'finished'
                    ? meters.answer(item.row.id, item.row.idle)
                    : undefined
                )
              )
            )
        ),
      h.section.attr('aria-label', 'Working').children(
        SectionLabel(h, 'Working', StateMarker(h, { state: 'working' }), sections.working.length),
        sections.working.length === 0
          ? h.p
              .class('text-muted-foreground border-hairline mx-4 border-t py-3 text-xs')
              .children('Nothing running.')
          : h.ul
              .attr('aria-label', 'Working sessions')
              .class('border-hairline mx-4 border-t')
              .children(sections.working.map(item => WorkingRow(h, context, item)))
      ),
      needsYou.length === 0 && NextUp(h, sections.snoozed, now),
      h.div
        .class('grid grid-cols-2 gap-2 px-4 pt-3.5')
        .children(
          Tile(
            h,
            'snoozed',
            sections.snoozed.length,
            soonest === undefined ? 'nothing snoozed' : `next: ${wakeText(soonest, now)}`,
            shown === 'snoozed'
          ),
          Tile(h, 'handled', sections.handled.length, 'in the last 24 h', shown === 'handled')
        ),
      h.div.attr('id', 'agents-phone-section').children(
        shown !== undefined &&
          h.section
            .attr('aria-label', sectionNames[shown])
            .class('mt-3.5')
            .children(SectionRows(h, context, shown, list, undefined))
      )
    )
  }
)
