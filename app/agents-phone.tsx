'use client'

import { useMemo } from 'react'
import type { ReactNode, Ref } from 'react'
import { SectionRows } from '@/app/agents-sections'
import { sectionNames } from '@/domain/AgentsCursor'
import { NeedsYouCard } from '@/app/needs-you-card'
import { PendingLaunches } from '@/app/pending-launches'
import { ProjectFilter } from '@/app/project-filter'
import type { ProjectFilterHandle } from '@/app/project-filter'
import { Age, RowLink } from '@/app/session-row'
import { wakeAtText, wakeText } from '@/domain/SnoozeTime'
import { StateMarker } from '@/app/state-marker'
import { labelClass } from '@/app/meter-cells'
import { UsageMeters } from '@/app/usage-meters'
import { servingText, sessionTitle, stuckText, waitText } from '@/domain/VltraFormat'
import { useVltra } from '@/app/vltra-context'
import { needYouCount, needYouText, showsWorking, workingDetail } from '@/domain/CountLine'
import { Logo } from '@/components/brand/logo'
import { projectCounts } from '@/domain/Board'
import type { AgentsList, AgentsSection, BoardRow } from '@/domain/Board'
import { isWaiting } from '@/domain/SessionState'
import type { Launch, VltraCounts } from '@/domain/Vltra'
import { cn } from '@/lib/utils'

// The Agents tab on the phone, one scrolling page: what needs you is the headline, then usage,
// the sessions that need you as cards, what is working, and Snoozed and Done as two tiles.

/** A section's label row: the uppercase name (after a marker, when given), the count right. */
function SectionLabel({
  name,
  marker,
  count
}: {
  readonly name: string
  readonly marker?: ReactNode
  readonly count?: number
}) {
  return (
    <h2 className="flex items-center justify-between px-4 pt-[22px] pb-2.5">
      <span className={cn(labelClass, 'flex items-center gap-2')}>
        {marker}
        <span className="text-foreground">{name}</span>
      </span>
      {count === undefined ? null : <span className={cn(labelClass, 'tabular-nums')}>{count}</span>}
    </h2>
  )
}

/**
 * The headline: how many sessions need you, large and green (`2 need you`), or `Nothing needs
 * you`; under it the rest of the desktop's count line, flat (`3 working · 1 waiting · 2
 * subagents · 1 stuck`, every part only when any; stuck in red). Counts follow the filter, like
 * the cards under them.
 */
function StateBlock({ counts }: { readonly counts: VltraCounts }) {
  const needYou = needYouCount(counts)

  const parts = [
    showsWorking(counts) ? (
      <span key="working" className="text-foreground">
        {counts.working} working
      </span>
    ) : undefined,
    ...workingDetail(counts).map(part => <span key={part}>{part}</span>),
    counts.stuck > 0 ? (
      <span key="stuck" className="text-destructive">
        {counts.stuck} stuck
      </span>
    ) : undefined
  ].filter(part => part !== undefined)

  return (
    <section aria-label="State" className="px-4 pt-[18px] pb-4">
      {needYou > 0 ? (
        <p className="flex items-baseline gap-3">
          <span className="text-attention text-[52px] leading-[0.9] font-semibold tracking-[-0.04em] tabular-nums">
            {needYou}
          </span>
          <span className="text-xl leading-none font-semibold tracking-[-0.01em]">
            {needYouText(needYou)}
          </span>
        </p>
      ) : (
        <p className="text-2xl leading-none font-semibold tracking-[-0.01em]">Nothing needs you</p>
      )}
      {parts.length === 0 ? null : (
        <p
          aria-label="Session counts"
          className="text-muted-foreground mt-3 text-[13px] leading-[1.4]"
        >
          {parts.flatMap((part, index) =>
            index === 0 ? [part] : [<span key={`separator-${part.key}`}> · </span>, part]
          )}
        </p>
      )}
    </section>
  )
}

/**
 * Under a working row's title: where it runs (`project · worktree`), then why it looks stuck (in
 * red) or what it waits on, the services it left running, and its subagents running now.
 */
function WorkingFacts({ item }: { readonly item: BoardRow }) {
  const { now } = useVltra()
  const { row } = item
  const stuck = stuckText(row, now)
  const subagents = row.children.filter(child => child.running).length

  const parts = [
    <span key="project">{item.project}</span>,
    item.worktree === undefined ? undefined : <span key="worktree">{item.worktree}</span>,
    stuck === undefined ? undefined : (
      <span key="stuck" className="text-destructive">
        {stuck}
      </span>
    ),
    stuck === undefined ? waitText(row, now)?.text : undefined,
    servingText(row)?.text,
    subagents > 0 ? `${subagents} ${subagents === 1 ? 'subagent' : 'subagents'}` : undefined
  ].filter(part => part !== undefined)

  return (
    <span className="text-muted-foreground col-start-2 col-end-4 truncate text-[11.5px] leading-[1.3]">
      {parts.flatMap((part, index) => (index === 0 ? [part] : [' · ', part]))}
    </span>
  )
}

/** A working session, one line: marker, title, age; where it runs and what it waits on under it. */
function WorkingRow({ item }: { readonly item: BoardRow }) {
  const { now } = useVltra()
  const { row } = item

  return (
    <li
      data-session={row.id}
      data-state={row.state}
      className="border-hairline active:bg-accent/40 relative grid grid-cols-[0.625rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b py-2.5"
    >
      <StateMarker state={row.state} failed={row.outcome === 'failed'} waiting={isWaiting(row)} />
      <RowLink row={row} className="truncate text-[13.5px] leading-[1.35] font-medium">
        {sessionTitle(row)}
      </RowLink>
      <span className="text-muted-foreground text-xs leading-none">
        <Age row={row} now={now} />
      </span>
      <WorkingFacts item={item} />
    </li>
  )
}

/** The section names on the phone's tiles. */
type TileSection = Exclude<AgentsSection, 'working'>

/** Snoozed or Done as a tile: label and `›`, the count, a muted line; a tap folds its list. */
function Tile({
  section,
  count,
  line,
  open,
  onToggle
}: {
  readonly section: TileSection
  readonly count: number
  readonly line: string
  readonly open: boolean
  readonly onToggle: (section: AgentsSection) => void
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="agents-phone-section"
      onClick={() => onToggle(section)}
      className="aria-expanded:border-foreground focus-visible:ring-ring/50 active:bg-accent/40 flex min-w-0 flex-col rounded-md border px-3 py-2.5 text-left outline-none focus-visible:ring-[3px]"
    >
      <span className={cn(labelClass, 'flex w-full justify-between')}>
        <span>{sectionNames[section]}</span>
        <span aria-hidden="true" className={cn('transition-transform', open && 'rotate-90')}>
          ›
        </span>
      </span>
      <span className="mt-2 text-lg leading-none font-semibold tabular-nums">{count}</span>
      <span className="text-muted-foreground mt-1.5 w-full truncate text-[11px] leading-[1.3]">
        {line}
      </span>
    </button>
  )
}

/**
 * When nothing needs you and something is snoozed: what comes back first (`<title> wakes at 9:00
 * tomorrow, then 7 more snoozed.`), in a dashed box.
 */
function NextUp({ snoozed }: { readonly snoozed: ReadonlyArray<BoardRow> }) {
  const { now } = useVltra()
  const [first] = snoozed

  if (first?.row.snoozedUntil === undefined) return null

  const more = snoozed.length - 1

  return (
    <section aria-label="Next up">
      <SectionLabel name="Next up" />
      <p className="text-muted-foreground mx-4 rounded-md border border-dashed px-3 py-2.5 text-xs leading-[1.45]">
        <span className="text-foreground font-medium">{sessionTitle(first.row)}</span> wakes at{' '}
        {wakeAtText(first.row.snoozedUntil, now)}
        {more > 0 ? `, then ${more} more snoozed.` : '.'}
      </p>
    </section>
  )
}

/**
 * The phone's Agents home (DESIGN.md "Clients" → Web → Phone), top to bottom: the wordmark and a
 * compact project filter; the state (`StateBlock`); the usage meters (`UsageMeters`, a tap opens
 * every account); launches being set up; the sessions that need you as cards (`NeedsYouCard`:
 * the latest answer, Done and Snooze, swipes); Working, always shown (`WorkingRow`); when nothing
 * needs you, the snooze that wakes first (`NextUp`); then Snoozed and Done as tiles, a tap showing
 * that section's rows under them (the same open section as the desktop's dock, `useOpenSection`).
 */
export function AgentsPhone({
  list,
  launches,
  open,
  onToggle,
  filterRef
}: {
  readonly list: AgentsList
  readonly launches: ReadonlyArray<Launch>
  readonly open: AgentsSection | undefined
  readonly onToggle: (section: AgentsSection) => void
  readonly filterRef: Ref<ProjectFilterHandle>
}) {
  const { view, now, nav } = useVltra()
  const counts = useMemo(() => projectCounts(view, now, nav.project), [view, now, nav.project])
  const { needsYou, sections } = list
  const soonest = sections.snoozed[0]?.row.snoozedUntil
  const shown = open === 'snoozed' || open === 'handled' ? open : undefined

  return (
    <div className="flex flex-col pb-6">
      <div className="flex h-12 items-center justify-between gap-4 px-4">
        <Logo className="h-3.5" />
        <ProjectFilter filterRef={filterRef} variant="compact" className="min-w-0" />
      </div>
      <StateBlock counts={counts} />
      <UsageMeters className="mx-4 w-auto" />
      {launches.length === 0 ? null : (
        <section aria-label="Provisioning">
          <SectionLabel name="Provisioning" count={launches.length} />
          <PendingLaunches launches={launches} className="border-t" />
        </section>
      )}
      {needsYou.length === 0 ? null : (
        <section aria-label="Need you">
          <SectionLabel
            name="Needs you"
            marker={<StateMarker state="blocked" />}
            count={needsYou.length}
          />
          <ul aria-label="Sessions" className="flex flex-col gap-2.5 px-4">
            {needsYou.map(item => (
              <NeedsYouCard key={item.row.id} item={item} />
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Working">
        <SectionLabel
          name="Working"
          marker={<StateMarker state="working" />}
          count={sections.working.length}
        />
        {sections.working.length === 0 ? (
          <p className="text-muted-foreground border-hairline mx-4 border-t py-3 text-xs">
            Nothing running.
          </p>
        ) : (
          <ul aria-label="Working sessions" className="border-hairline mx-4 border-t">
            {sections.working.map(item => (
              <WorkingRow key={item.row.id} item={item} />
            ))}
          </ul>
        )}
      </section>
      {needsYou.length === 0 ? <NextUp snoozed={sections.snoozed} /> : null}
      <div className="grid grid-cols-2 gap-2 px-4 pt-3.5">
        <Tile
          section="snoozed"
          count={sections.snoozed.length}
          line={soonest === undefined ? 'nothing snoozed' : `next: ${wakeText(soonest, now)}`}
          open={shown === 'snoozed'}
          onToggle={onToggle}
        />
        <Tile
          section="handled"
          count={sections.handled.length}
          line="in the last 24 h"
          open={shown === 'handled'}
          onToggle={onToggle}
        />
      </div>
      <div id="agents-phone-section">
        {shown === undefined ? null : (
          <section aria-label={sectionNames[shown]} className="mt-3.5">
            <SectionRows
              section={shown}
              rows={sections[shown]}
              cursor={undefined}
              olderHandled={list.olderHandled}
              className="border-t"
            />
          </section>
        )}
      </div>
    </div>
  )
}
