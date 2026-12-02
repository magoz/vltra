'use client'

import type { MouseEvent, ReactNode } from 'react'
import {
  activityText,
  endText,
  pendingText,
  relativeTime,
  sessionTitle,
  stuckText,
  waitText
} from '@/app/vltra-format'
import { sessionHref, useVltra } from '@/app/vltra-context'
import { ReopenButton } from '@/app/handled-button'
import { wakeText } from '@/app/snooze-time'
import { StateMarker } from '@/app/state-marker'
import type { BoardRow } from '@/lib/data/vltra/board'
import { isSnoozed, isWaiting } from '@/lib/data/vltra/state'
import type { VltraRow } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

// The pieces both pages build sessions from: the link that opens the session, the age, the fact
// line and its labels. Agents cards are in `agent-card.tsx`; Projects rows are below.

/** Plain left click (no modifier): handle it in place instead of following the link. */
export const isPlainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/**
 * The session's link: opens its chat (`?session=`) beside the current page; covers its whole
 * card or row (`relative` parent), below the inline controls (`relative z-10`).
 */
export function RowLink({
  row,
  className,
  children
}: {
  readonly row: VltraRow
  readonly className?: string
  readonly children: ReactNode
}) {
  const { nav, selection } = useVltra()

  return (
    <a
      href={sessionHref(nav, row.id)}
      aria-current={row.id === selection.selected ? 'true' : undefined}
      onClick={event => {
        if (!isPlainClick(event)) return

        event.preventDefault()
        selection.select(row.id)
      }}
      className={cn(
        'focus-visible:after:ring-ring/50 min-w-0 outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-inset',
        className
      )}
    >
      {children}
    </a>
  )
}

export function Age({ row, now }: { readonly row: VltraRow; readonly now: number }) {
  return (
    <time dateTime={new Date(row.activeAt).toISOString()}>{relativeTime(row.activeAt, now)}</time>
  )
}

/** Secondary facts in one muted line. */
export function FactLine({ children }: { readonly children: ReactNode }) {
  return (
    <div className="text-muted-foreground flex flex-wrap gap-x-3.5 gap-y-0.5 break-words">
      {children}
    </div>
  )
}

/** How the run ended, when it needs saying: failed (red) or stopped by OpenCode. */
function EndLabel({ row }: { readonly row: VltraRow }) {
  return (
    <span className={row.outcome === 'failed' ? 'text-destructive' : undefined}>
      {endText(row)}
    </span>
  )
}

/** The session's folder was deleted: it counts as handled until I reopen it. */
export function GoneLabel() {
  return <span className="text-muted-foreground">folder deleted</span>
}

/**
 * A handled session can be reopened unless it never ran: by its marker, or (without one) because
 * its folder is gone.
 */
export const isReopenable = (row: VltraRow) =>
  row.state === 'handled' && (row.gone ? row.idle !== undefined : row.handled !== undefined)

/** The one-line state label of a Projects row. */
function StateLabel({ row, now }: { readonly row: VltraRow; readonly now: number }) {
  switch (row.state) {
    case 'blocked':
      return <span className="text-attention">blocked · {pendingText(row)}</span>
    case 'working': {
      const stuck = stuckText(row, now)

      return stuck === undefined ? (
        <span>
          {row.activity === undefined
            ? (waitText(row, now)?.text ?? 'working')
            : activityText(row.activity)}
        </span>
      ) : (
        <span className="text-destructive">{stuck}</span>
      )
    }

    case 'finished':
      return isSnoozed(row, now) && row.snoozedUntil !== undefined ? (
        <span>snoozed · {wakeText(row.snoozedUntil, now)}</span>
      ) : (
        <EndLabel row={row} />
      )
    case 'handled':
      return row.gone ? <GoneLabel /> : <span>done</span>
  }
}

/**
 * A Projects row: marker, title (one line) and age, then where it runs (its worktree, the
 * directory in Other) and its state label. Handled rows offer Reopen. The open session is marked
 * (tint and a green left edge, as in Agents).
 */
export function ProjectRow({
  item,
  now,
  place
}: {
  readonly item: BoardRow
  readonly now: number
  /** Directory or worktree to show before the state label. */
  readonly place: string | undefined
}) {
  const { row } = item
  const { selection } = useVltra()
  const handled = row.state === 'handled'

  return (
    <li
      data-session={row.id}
      data-state={row.state}
      data-selected={row.id === selection.selected}
      className="border-hairline hover:bg-accent/60 data-[selected=true]:border-l-attention data-[selected=true]:bg-accent/60 relative grid grid-cols-[0.875rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-[3px] border-b border-l-2 border-l-transparent py-2 pr-2.5 pl-2"
    >
      <StateMarker
        state={row.state}
        failed={row.outcome === 'failed'}
        waiting={isWaiting(row)}
        className="justify-self-start"
      />
      <RowLink
        row={row}
        className={cn(
          'truncate text-[13.5px] leading-[1.3] font-medium',
          handled ? 'text-muted-foreground' : undefined
        )}
      >
        {sessionTitle(row)}
      </RowLink>
      <span className="text-muted-foreground text-right text-[11.5px] leading-none whitespace-nowrap">
        <Age row={row} now={now} />
      </span>
      <span className="text-muted-foreground col-start-2 truncate text-[11.5px] leading-[1.2]">
        {place === undefined ? null : `${place} · `}
        <StateLabel row={row} now={now} />
      </span>
      {isReopenable(row) ? (
        <span className="col-start-3 row-start-2 justify-self-end">
          <ReopenButton sessionID={row.id} size="sm" />
        </span>
      ) : null}
    </li>
  )
}
