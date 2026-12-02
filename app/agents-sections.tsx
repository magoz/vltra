'use client'

import { useEffect, useRef } from 'react'
import { AgentCard } from '@/app/agent-card'
import { NavLink } from '@/app/nav-link'
import { RowLink } from '@/app/session-row'
import { ResnoozeButton, UnsnoozeButton } from '@/app/snooze-dialog'
import { wakeText } from '@/app/snooze-time'
import { sessionTitle } from '@/app/vltra-format'
import { useVltra } from '@/app/vltra-context'
import { agentsSections } from '@/lib/data/vltra/board'
import type { AgentsList, AgentsSection, BoardRow } from '@/lib/data/vltra/board'
import { isStuck } from '@/lib/data/vltra/state'
import { cn } from '@/lib/utils'

export const sectionNames: Readonly<Record<AgentsSection, string>> = {
  working: 'Working',
  snoozed: 'Snoozed',
  handled: 'Done'
}

const emptyText: Readonly<Record<AgentsSection, string>> = {
  working: 'Nothing running.',
  snoozed: 'Nothing snoozed.',
  handled: 'Nothing done in the last 24h.'
}

/** The keyboard cursor's key for a section's header (rows use their session id). */
export const sectionKey = (section: AgentsSection): string => `section:${section}`

/** The sections the dock shows: Snoozed only while something is snoozed. */
export const shownSections = (list: AgentsList): ReadonlyArray<AgentsSection> =>
  agentsSections.filter(section => section !== 'snoozed' || list.sections.snoozed.length > 0)

// `outline-solid` too: the header's `outline-none` sets Tailwind's outline style to none, which
// `outline` alone keeps (it reads `--tw-outline-style`).
const cursorOutline =
  'lg:data-[cursor=true]:outline-attention lg:data-[cursor=true]:outline lg:data-[cursor=true]:outline-solid lg:data-[cursor=true]:-outline-offset-1'

/** A snoozed session: when it comes back, Snooze (the picker again) and Wake (back now). */
function SnoozedRow({ item, cursor }: { readonly item: BoardRow; readonly cursor: boolean }) {
  const { now, selection } = useVltra()
  const { row, project } = item
  const ref = useRef<HTMLLIElement>(null)

  useEffect(() => {
    if (cursor) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [cursor])

  return (
    <li
      ref={ref}
      data-session={row.id}
      data-cursor={cursor}
      data-selected={row.id === selection.selected}
      className={cn(
        'hover:bg-accent/40 data-[selected=true]:bg-accent/60 data-[selected=true]:border-l-attention relative flex items-center gap-2 border-b border-l-2 border-l-transparent py-1.5 pr-2 pl-2.5',
        cursorOutline
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-muted-foreground truncate text-xs">{project}</span>
        <RowLink row={row} className="text-muted-foreground truncate">
          {sessionTitle(row)}
        </RowLink>
      </div>
      <span className="text-muted-foreground shrink-0 text-xs">
        {row.snoozedUntil === undefined ? null : wakeText(row.snoozedUntil, now)}
      </span>
      <ResnoozeButton sessionID={row.id} />
      <UnsnoozeButton sessionID={row.id} />
    </li>
  )
}

/** A header's right side: the count; Working also its stuck ones, so a closed section hides none. */
function HeaderCount({
  section,
  rows
}: {
  readonly section: AgentsSection
  readonly rows: ReadonlyArray<BoardRow>
}) {
  const { now } = useVltra()
  const stuck = section === 'working' ? rows.filter(item => isStuck(item.row, now)).length : 0

  return (
    <span className="flex items-baseline gap-3 normal-case tabular-nums">
      {stuck > 0 ? <span className="text-destructive">{stuck} stuck</span> : null}
      <span>{section === 'handled' ? `last 24h · ${rows.length}` : rows.length}</span>
    </span>
  )
}

/**
 * An open section's rows: snoozed ones with their wake time, Snooze and Wake; the others as
 * Agents' cards; Done then "N more → Projects". The desktop dock shows them under the header, the
 * phone under its tiles.
 */
export function SectionRows({
  section,
  rows,
  cursor,
  olderHandled,
  className
}: {
  readonly section: AgentsSection
  readonly rows: ReadonlyArray<BoardRow>
  readonly cursor: string | undefined
  readonly olderHandled: number
  readonly className?: string
}) {
  return (
    <div className={cn('flex flex-col', className)}>
      {rows.length === 0 ? (
        <p className="text-muted-foreground px-3 py-4 text-center text-xs">{emptyText[section]}</p>
      ) : (
        <ul aria-label={`${sectionNames[section]} sessions`}>
          {rows.map(item =>
            section === 'snoozed' ? (
              <SnoozedRow key={item.row.id} item={item} cursor={item.row.id === cursor} />
            ) : (
              <AgentCard key={item.row.id} item={item} cursor={item.row.id === cursor} />
            )
          )}
        </ul>
      )}
      {section === 'handled' && olderHandled > 0 ? (
        <NavLink
          screen="projects"
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 px-3 py-2 text-xs outline-none focus-visible:ring-[3px]"
        >
          {olderHandled} more → Projects
        </NavLink>
      ) : null}
    </div>
  )
}

function Section({
  section,
  rows,
  open,
  cursor,
  olderHandled,
  onToggle
}: {
  readonly section: AgentsSection
  readonly rows: ReadonlyArray<BoardRow>
  readonly open: boolean
  readonly cursor: string | undefined
  readonly olderHandled: number
  readonly onToggle: (section: AgentsSection) => void
}) {
  const header = useRef<HTMLButtonElement>(null)
  const onHeader = cursor === sectionKey(section)

  useEffect(() => {
    if (onHeader) header.current?.scrollIntoView?.({ block: 'nearest' })
  }, [onHeader])

  return (
    <section
      aria-label={sectionNames[section]}
      data-section={section}
      className={cn('flex flex-col border-t', open && 'lg:min-h-0')}
    >
      <button
        ref={header}
        type="button"
        aria-expanded={open}
        data-cursor={onHeader}
        onClick={() => onToggle(section)}
        className={cn(
          'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex w-full shrink-0 items-baseline justify-between px-3 py-2 text-xs tracking-widest uppercase outline-none focus-visible:ring-[3px] focus-visible:ring-inset',
          cursorOutline
        )}
      >
        <span>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> {sectionNames[section]}
        </span>
        <HeaderCount section={section} rows={rows} />
      </button>
      {open ? (
        <SectionRows
          section={section}
          rows={rows}
          cursor={cursor}
          olderHandled={olderHandled}
          className="border-t lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain"
        />
      ) : null}
    </section>
  )
}

/**
 * The Agents tab's sections under its needs-me list, docked at the foot of the sidebar on desktop
 * (after the list on the phone): Working (stuck ones counted in red on its header), Snoozed (only
 * while any) and Done (the last 24h, then "N more → Projects"). Each is a header with its count;
 * at most one is open, its rows under its header, scrolling on their own within 60% of the
 * sidebar, so the list above keeps the rest.
 */
export function AgentsDock({
  list,
  open,
  cursor,
  onToggle
}: {
  readonly list: AgentsList
  readonly open: AgentsSection | undefined
  /** The keyboard cursor: a session id, or a header's `sectionKey`. */
  readonly cursor: string | undefined
  readonly onToggle: (section: AgentsSection) => void
}) {
  return (
    <div className="flex shrink-0 flex-col lg:max-h-[60%] lg:min-h-0">
      {shownSections(list).map(section => (
        <Section
          key={section}
          section={section}
          rows={list.sections[section]}
          open={section === open}
          cursor={cursor}
          olderHandled={list.olderHandled}
          onToggle={onToggle}
        />
      ))}
    </div>
  )
}
