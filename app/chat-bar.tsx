'use client'

import { CheckIcon, ChevronLeftIcon, EllipsisIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useLauncher } from '@/app/launcher-context'
import { isReopenable } from '@/app/session-row'
import { useSnoozePicker } from '@/app/snooze-dialog'
import { StateMarker } from '@/app/state-marker'
import { useHandled } from '@/app/use-handled'
import { useKeymap } from '@/app/use-settings'
import { sessionHref, useVltra } from '@/app/vltra-context'
import { relativeTime } from '@/app/vltra-format'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  sheetRow
} from '@/components/ui/sheet'
import type { BoardRow } from '@/lib/data/vltra/board'
import { worktreeAt } from '@/lib/data/vltra/checkouts'
import { shortcutLabel } from '@/lib/data/vltra/keymap'
import { canMarkDone, isWaiting } from '@/lib/data/vltra/state'
import type { VltraRow } from '@/lib/data/vltra/types'
import { cn } from '@/lib/utils'

/** The state as one word for the bar: `waiting` and `failed` say more than the state's name. */
const stateWord = (row: VltraRow): string => {
  switch (row.state) {
    case 'blocked':
      return 'blocked'
    case 'working':
      return isWaiting(row) ? 'waiting' : 'working'
    case 'finished':
      return row.outcome === 'failed' ? 'failed' : 'finished'
    case 'handled':
      return 'done'
  }
}

/** `finished 12m · vltra · main · #318`: the state and its age, where it runs, the PR's number. */
function StateLine({ item }: { readonly item: BoardRow }) {
  const { now } = useVltra()
  const { list } = useLauncher()
  const { row } = item
  const pr = item.worktree === undefined ? undefined : worktreeAt(list, row.directory)?.pr

  const place = [
    `${stateWord(row)} ${relativeTime(row.activeAt, now)}`,
    item.project,
    item.worktree,
    pr?.number === undefined || pr.state === 'none' || pr.state === 'unknown'
      ? undefined
      : `#${pr.number}`
  ].filter(part => part !== undefined)

  return (
    <p
      title={row.directory}
      className="text-muted-foreground mt-[3px] flex items-center gap-1.5 overflow-hidden text-[11.5px] leading-[1.3] whitespace-nowrap"
    >
      <StateMarker state={row.state} failed={row.outcome === 'failed'} waiting={isWaiting(row)} />
      <span className="truncate">{place.join(' · ')}</span>
    </p>
  )
}

/**
 * The chat bar's menu, a bottom sheet: Snooze… (finished), Reopen (done), Open in a new tab
 * (OpenCode's own page) and Copy link (this session in Vltra), then Cancel.
 */
function ChatMenu({ row }: { readonly row: VltraRow }) {
  const { nav } = useVltra()
  const { reopen } = useHandled()
  const { pick } = useSnoozePicker()
  const [open, setOpen] = useState(false)

  const run = (action: () => void) => () => {
    setOpen(false)
    action()
  }

  const copyLink = () => {
    const link = new URL(sessionHref(nav, row.id), window.location.href).href

    navigator.clipboard
      .writeText(link)
      .then(() => toast('Link copied'))
      .catch(() => toast.error('Could not copy the link'))
  }

  return (
    <>
      <button
        type="button"
        aria-label="More"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="text-muted-foreground focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md border outline-none focus-visible:ring-[3px]"
      >
        <EllipsisIcon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Session</SheetTitle>
          </SheetHeader>
          <nav aria-label="Session actions" className="flex flex-col">
            {row.state === 'finished' ? (
              <button type="button" onClick={run(() => pick(row.id))} className={sheetRow}>
                Snooze…
              </button>
            ) : null}
            {isReopenable(row) ? (
              <button type="button" onClick={run(() => reopen(row.id))} className={sheetRow}>
                Reopen
              </button>
            ) : null}
            <a
              href={row.links.web}
              target="_blank"
              rel="noreferrer"
              onClick={() => setOpen(false)}
              className={sheetRow}
            >
              Open in a new tab
            </a>
            <button type="button" onClick={run(copyLink)} className={sheetRow}>
              Copy link
            </button>
          </nav>
          <SheetClose className={cn(sheetRow, 'text-muted-foreground justify-center border-b-0')}>
            Cancel
          </SheetClose>
        </SheetContent>
      </Sheet>
    </>
  )
}

/**
 * The open session's bar on the phone, 60px: back (to the list), the title over its state and
 * where it runs (`StateLine`), `Done` for a finished run (the next one that needs you opens, as
 * on the card), and `⋯` for the rest (`ChatMenu`). Desktop keeps its slim toolbar.
 */
export function ChatBar({
  title,
  item,
  onClose
}: {
  readonly title: string
  /** The row, when Vltra lists the session. */
  readonly item: BoardRow | undefined
  readonly onClose: () => void
}) {
  const { markHandled } = useHandled()
  const keymap = useKeymap()
  const row = item?.row

  return (
    <div className="bg-background flex h-15 shrink-0 items-center gap-2.5 border-b pr-3 pl-2">
      <button
        type="button"
        aria-label="Back to Vltra"
        onClick={onClose}
        className="focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px]"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
      </button>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm leading-[1.3] font-semibold">{title}</h2>
        {item === undefined ? null : <StateLine item={item} />}
      </div>
      {row !== undefined && canMarkDone(row) ? (
        <Button
          variant="default"
          className="h-10 gap-2 px-3.5 text-[13px] md:h-10 md:px-3.5 md:text-[13px]"
          title={`Mark done (${shortcutLabel(keymap, 'done')})`}
          onClick={() => markHandled(row.id)}
        >
          <CheckIcon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
          Done
        </Button>
      ) : null}
      {row === undefined ? null : <ChatMenu row={row} />}
    </div>
  )
}
