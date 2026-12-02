'use client'

import { CheckIcon } from 'lucide-react'
import { WorktreeLine } from '@/app/agent-card'
import { Age, GoneLabel, RowLink } from '@/app/session-row'
import { useSnoozePicker } from '@/app/snooze-dialog'
import { StateMarker } from '@/app/state-marker'
import { useHandled } from '@/app/use-handled'
import { useRunSummary } from '@/app/use-run-summary'
import { useKeymap } from '@/app/use-settings'
import { useSwipe } from '@/app/use-swipe'
import { sessionTitle } from '@/app/vltra-format'
import { useVltra } from '@/app/vltra-context'
import { Button } from '@/components/ui/button'
import type { BoardRow } from '@/lib/data/vltra/board'
import { shortcutLabel } from '@/lib/data/vltra/keymap'
import { canMarkDone, isWaiting } from '@/lib/data/vltra/state'
import { cn } from '@/lib/utils'

/** The card's two actions: 38px tall, half the card each (one alone takes it all). */
const actionClass = 'relative z-10 h-[38px] flex-1 gap-2 text-[13px] md:h-[38px] md:text-[13px]'

/**
 * A session that needs you, as the phone's Agents home shows it: a card with the marker, project
 * and age; the title; for a finished run its latest answer in two muted lines (`useRunSummary`,
 * nothing while it loads or when it fails); the worktree and its PR; then Done (green, the check)
 * and Snooze, the same actions as the desktop row's hover buttons. A blocked one keeps its badge
 * and has no actions: its ask is answered in the chat. Tapping the card opens the session;
 * swiping it left marks it done, right opens the snooze picker.
 */
export function NeedsYouCard({ item }: { readonly item: BoardRow }) {
  const { row } = item
  const { now } = useVltra()
  const { markHandled } = useHandled()
  const { pick } = useSnoozePicker()
  const keymap = useKeymap()
  const done = canMarkDone(row)
  const snoozable = row.state === 'finished'
  const answer = useRunSummary(row.id, row.state === 'finished' ? row.idle : undefined)

  const swipe = useSwipe(
    done ? () => markHandled(row.id) : undefined,
    snoozable ? () => pick(row.id) : undefined
  )

  return (
    <li
      data-session={row.id}
      data-state={row.state}
      className="relative shrink-0 overflow-hidden rounded-md"
    >
      {swipe.offset < 0 ? (
        <div
          aria-hidden="true"
          className="bg-attention/15 text-attention absolute inset-0 flex items-center justify-end pr-5 font-semibold"
        >
          Done
        </div>
      ) : null}
      {swipe.offset > 0 ? (
        <div
          aria-hidden="true"
          className="bg-accent text-foreground absolute inset-0 flex items-center justify-start pl-5 font-semibold"
        >
          Snooze
        </div>
      ) : null}
      <div
        {...swipe.handlers}
        style={swipe.style}
        className={cn(
          'bg-card relative flex flex-col rounded-md border px-3.5 py-3',
          (done || snoozable) && 'touch-pan-y',
          swipe.offset === 0 && 'transition-transform'
        )}
      >
        <div className="text-muted-foreground flex items-center gap-2 text-xs leading-none">
          <StateMarker
            state={row.state}
            failed={row.outcome === 'failed'}
            waiting={isWaiting(row)}
          />
          <span className="min-w-0 flex-1 truncate">{item.project}</span>
          {row.state === 'blocked' ? (
            <span className="border-attention text-attention shrink-0 border px-1 py-0.5">
              blocked
            </span>
          ) : null}
          <Age row={row} now={now} />
        </div>
        <RowLink
          row={row}
          className="mt-[9px] mb-1.5 text-[15px] leading-[1.35] font-semibold tracking-[-0.01em] break-words"
        >
          {sessionTitle(row)}
        </RowLink>
        {answer === undefined ? null : (
          <p className="text-muted-foreground line-clamp-2 text-[12.5px] leading-normal">
            {answer}
          </p>
        )}
        <WorktreeLine item={item} className="mt-2.5 text-[11.5px] leading-none" />
        {row.gone ? (
          <p className="mt-2.5 text-[11.5px]">
            <GoneLabel />
          </p>
        ) : null}
        {done || snoozable ? (
          <div className="border-hairline mt-3 flex gap-2 border-t pt-3">
            {done ? (
              <Button
                variant="default"
                className={actionClass}
                title={`Mark done (${shortcutLabel(keymap, 'done')})`}
                onClick={() => markHandled(row.id)}
              >
                <CheckIcon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
                Done
              </Button>
            ) : null}
            {snoozable ? (
              <Button
                variant="outline"
                className={actionClass}
                title={`Snooze (${shortcutLabel(keymap, 'snooze')})`}
                onClick={() => pick(row.id)}
              >
                Snooze
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  )
}
