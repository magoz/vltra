import type { BoardRow } from '#domain/Board'
import { worktreeAt } from '#domain/Checkouts'
import { canMarkDone, isReopenable, isWaiting } from '#domain/SessionState'
import { wakeText } from '#domain/SnoozeTime'
import type { Launch, LauncherList, VltraRow } from '#domain/Vltra'
import {
  elapsedText,
  relativeTime,
  servingText,
  sessionTitle,
  stuckText,
  waitText
} from '#domain/VltraFormat'
import type { Html } from 'effect/ui/html'
import { PrBadge } from '../components/PrBadge.ts'
import { ScrollIntoView } from '../components/ScrollIntoView.ts'
import { StateMarker } from '../components/StateMarker.ts'
import { buttonClass } from '../kit/Button.ts'
import { cn } from '../kit/ClassNames.ts'
import { swipeContentClass, swipeGroupClass, swipeRowAttrs } from '../kit/Swipe.ts'
import type { SwipeSide } from '../kit/Swipe.ts'
import { AppRoute, withSession } from '../routes.ts'
import type { DashboardRoute } from '../routes.ts'
import { ShellMessage } from '../shell/ShellModel.ts'

// A session's rows in the Agents sidebar, as the Next app draws them (`app/agent-card.tsx`,
// `agents-sections.tsx`' `SnoozedRow`, `pending-launches.tsx`, `session-row.tsx`'s pieces).

type H = Html.H<ShellMessage>

/** What every row reads beside its own: where the page is, the clock, the open session, PRs. */
export type RowContext = {
  readonly route: DashboardRoute
  readonly now: number
  readonly selected: string | undefined
  readonly launcherList: LauncherList | undefined
  /** The Done and Snooze buttons' hints (`shortcutLabel`). */
  readonly doneKey: string
  readonly snoozeKey: string
}

type PointerPayload = {
  readonly button: number
  readonly shift: boolean
  readonly ctrl: boolean
  readonly alt: boolean
  readonly meta: boolean
}

/** A plain left click (no modifier): handled in place instead of following the link. */
export const isPlainClick = (payload: PointerPayload) =>
  payload.button === 0 && !payload.meta && !payload.ctrl && !payload.shift && !payload.alt

/**
 * The session's link: opens its chat (`?session=`) beside the current page; covers its whole card
 * (`relative` parent), below the inline controls (`relative z-10`). A plain click opens it in place
 * (`ClickedSession`); a new tab or a copy gets the URL.
 */
export const RowLink = (h: H, context: RowContext, row: VltraRow, className: string) =>
  h.a
    .attrs({
      href: AppRoute.print(withSession(context.route, row.id)),
      'aria-current': row.id === context.selected ? 'true' : undefined
    })
    .on(
      'click',
      payload =>
        isPlainClick(payload) ? ShellMessage.ClickedSession({ sessionID: row.id }) : undefined,
      { preventDefault: true }
    )
    .class(
      cn(
        'focus-visible:after:ring-ring/50 min-w-0 outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-inset',
        className
      )
    )
    .children(sessionTitle(row))

/** The row's age: `now`, `4m`, `3h`, `2d`. */
export const Age = (h: H, row: VltraRow, now: number) =>
  h.time
    .attr('datetime', new Date(row.activeAt).toISOString())
    .children(relativeTime(row.activeAt, now))

const factLineClass = 'text-muted-foreground flex flex-wrap gap-x-3.5 gap-y-0.5 break-words'

/**
 * What a card says beyond its title, if anything: why a working run looks stuck, what it waits on,
 * the services it left running, and a deleted folder.
 */
const Flags = (h: H, row: VltraRow, now: number) => {
  const stuck = row.state === 'working' ? stuckText(row, now) : undefined
  const waiting = waitText(row, now)
  const serving = servingText(row)

  if (stuck === undefined && waiting === undefined && serving === undefined && !row.gone) {
    return null
  }

  return h.div
    .class(factLineClass)
    .children(
      stuck !== undefined && h.span.class('text-destructive').children(stuck),
      waiting !== undefined &&
        h.span.attr('title', waiting.details).class('break-all').children(waiting.text),
      serving !== undefined && h.span.attr('title', serving.details).children(serving.text),
      row.gone && h.span.class('text-muted-foreground').children('folder deleted')
    )
}

/**
 * A row's own buttons (Snooze, Done): with a mouse only on hover, left of the age (the project
 * name gives way). Touch: never.
 */
const hoverOnly = 'relative z-10 -my-1 hidden self-center pointer-fine:group-hover/card:inline-flex'

export const SnoozeButton = (h: H, context: RowContext, sessionID: string, className: string) =>
  h.button
    .attrs({ type: 'button', title: `Snooze (${context.snoozeKey})` })
    .class(buttonClass({ variant: 'outline', size: 'sm', className }))
    .on('click', ShellMessage.ClickedSnooze({ sessionID }))
    .children('Snooze')

/** `✔ Done`: marks a finished session's latest run done; the toast that follows offers Undo. */
export const DoneButton = (h: H, context: RowContext, sessionID: string, className: string) =>
  h.button
    .attrs({ type: 'button', title: `Mark done (${context.doneKey})` })
    .class(buttonClass({ variant: 'outline', size: 'sm', className }))
    .on('click', ShellMessage.ClickedDone({ sessionID }))
    .children(h.span.attr('aria-hidden', 'true').children('✔'), 'Done')

/** Removes the done marker, so the session's latest run needs me again. */
export const ReopenButton = (h: H, sessionID: string, className?: string) =>
  h.button
    .attr('type', 'button')
    .class(
      buttonClass({ variant: 'outline', size: 'sm', className: cn('relative z-10', className) })
    )
    .on('click', ShellMessage.ClickedReopen({ sessionID }))
    .children('Reopen')

/**
 * Where a worktree session runs, under its title: the worktree on the left, its PR and the issues
 * that closes on the right, linked (from the launcher's list, once loaded). Nothing for a
 * repository's primary checkout.
 */
export const WorktreeLine = (
  h: H,
  item: BoardRow,
  list: LauncherList | undefined,
  className?: string
) => {
  if (item.worktree === undefined) return null

  const pr = worktreeAt(list, item.row.directory)?.pr

  return h.div
    .class(cn('text-muted-foreground flex items-baseline gap-3 text-xs', className))
    .children(
      h.span
        .attr('title', item.row.directory)
        .class('min-w-0 flex-1 truncate')
        .children(item.worktree),
      pr !== undefined && PrBadge(h, { pr, link: true, className: 'relative z-10 shrink-0' })
    )
}

/** What a swipe reveals under a row as it moves (`side`: the way it goes). */
export const SwipeLabel = (h: H, side: SwipeSide, text: string) =>
  h.div
    .attr('aria-hidden', 'true')
    .class(
      cn(
        'absolute inset-0 hidden items-center font-semibold',
        side === 'left'
          ? 'bg-attention/15 text-attention justify-end pr-5 group-data-[swipe=left]/swipe:flex'
          : 'bg-accent text-foreground justify-start pl-5 group-data-[swipe=right]/swipe:flex'
      )
    )
    .children(text)

const cardClass =
  'group/card bg-background data-[selected=true]:border-l-attention lg:data-[cursor=true]:outline-attention hover:bg-accent/40 data-[selected=true]:bg-accent/60 relative flex flex-col gap-1 border-b border-l-2 border-l-transparent py-2 pr-3 pl-2.5 lg:data-[cursor=true]:outline lg:data-[cursor=true]:-outline-offset-1'

/**
 * A session's row in the Agents sidebar: marker (red for a failed run), project, a "blocked" badge,
 * Snooze and `✔ Done` left of the age on hover when finished, age, title, the worktree line, the
 * flags, then Reopen when done. A hairline under it, the open session tinted with a green left
 * edge; `cursor` is the keyboard's stop.
 */
export const AgentCard = (h: H, context: RowContext, item: BoardRow, cursor: boolean) => {
  const { row } = item
  const finished = canMarkDone(row)

  const card = h.li
    .key(row.id)
    .attrs({ 'data-session': row.id, 'data-state': row.state, 'data-cursor': String(cursor) })
    // A finger swipes a finished row left: Done (the shell's `TrackSwipes`).
    .attrs(swipeRowAttrs(row.id, { left: finished, right: false }))
    .class(cn('relative shrink-0 overflow-hidden', swipeGroupClass))

  return (cursor ? card.onMount(ScrollIntoView({})) : card).children(
    finished && SwipeLabel(h, 'left', 'Done'),
    h.div
      .attrs({
        'data-selected': String(row.id === context.selected),
        'data-cursor': String(cursor)
      })
      .class(cn(cardClass, finished && 'touch-pan-y', swipeContentClass))
      .children(
        h.div.class('text-muted-foreground flex items-baseline gap-2 text-xs').children(
          StateMarker(h, {
            state: row.state,
            failed: row.outcome === 'failed',
            waiting: isWaiting(row),
            className: 'shrink-0 translate-y-px self-center'
          }),
          h.span.class('min-w-0 flex-1 truncate').children(item.project),
          row.state === 'blocked' &&
            h.span
              .class('border-attention text-attention shrink-0 border px-1')
              .children('blocked'),
          row.state === 'finished' && SnoozeButton(h, context, row.id, hoverOnly),
          finished && DoneButton(h, context, row.id, hoverOnly),
          Age(h, row, context.now)
        ),
        RowLink(
          h,
          context,
          row,
          cn('break-words', row.state === 'handled' ? undefined : 'font-semibold')
        ),
        WorktreeLine(h, item, context.launcherList),
        Flags(h, row, context.now),
        isReopenable(row) && h.div.class('flex').children(ReopenButton(h, row.id))
      )
  )
}

// `outline-solid` too: the header's `outline-none` sets Tailwind's outline style to none, which
// `outline` alone keeps (it reads `--tw-outline-style`).
export const cursorOutline =
  'lg:data-[cursor=true]:outline-attention lg:data-[cursor=true]:outline lg:data-[cursor=true]:outline-solid lg:data-[cursor=true]:-outline-offset-1'

const ghostSm = (className?: string) =>
  buttonClass({ variant: 'ghost', size: 'sm', className: cn('relative z-10', className) })

/** A snoozed session: when it comes back, Snooze (the picker again) and Wake (back now). */
export const SnoozedRow = (h: H, context: RowContext, item: BoardRow, cursor: boolean) => {
  const { row, project } = item

  const element = h.li
    .key(row.id)
    .attrs({
      'data-session': row.id,
      'data-cursor': String(cursor),
      'data-selected': String(row.id === context.selected)
    })
    .class(
      cn(
        'hover:bg-accent/40 data-[selected=true]:bg-accent/60 data-[selected=true]:border-l-attention relative flex items-center gap-2 border-b border-l-2 border-l-transparent py-1.5 pr-2 pl-2.5',
        cursorOutline
      )
    )

  return (cursor ? element.onMount(ScrollIntoView({})) : element).children(
    h.div
      .class('flex min-w-0 flex-1 flex-col gap-0.5')
      .children(
        h.span.class('text-muted-foreground truncate text-xs').children(project),
        RowLink(h, context, row, 'text-muted-foreground truncate')
      ),
    h.span
      .class('text-muted-foreground shrink-0 text-xs')
      .children(row.snoozedUntil === undefined ? null : wakeText(row.snoozedUntil, context.now)),
    h.button
      .attr('type', 'button')
      .class(ghostSm())
      .on('click', ShellMessage.ClickedSnooze({ sessionID: row.id }))
      .children('Snooze'),
    h.button
      .attr('type', 'button')
      .class(ghostSm())
      .on('click', ShellMessage.ClickedWake({ sessionID: row.id }))
      .children('Wake')
  )
}

const statusText: Readonly<Record<Launch['status'], string>> = {
  provisioning: 'provisioning…',
  'creating-session': 'starting the session…',
  ready: 'ready',
  failed: 'failed'
}

/**
 * A launch as a session-to-be, shaped like `AgentCard`: a dashed pulsing square (filled red once
 * failed), repository · branch, a ticking clock, the task as its title, then what it is doing or
 * the failure with what was kept and × (`dismissing`: on its way, it waits).
 */
export const LaunchCard = (h: H, launch: Launch, now: number, dismissing: boolean) => {
  const failed = launch.status === 'failed'
  const until = failed ? launch.updatedAt : Math.max(now, launch.updatedAt)

  return h.li
    .key(launch.id)
    .attrs({ 'data-launch': launch.id, 'data-status': launch.status })
    .class('shrink-0')
    .children(
      h.div
        .class(
          cn(
            'bg-background flex flex-col gap-1 border-b border-l-2 border-l-transparent py-2 pr-3 pl-2.5',
            failed && 'bg-destructive/5'
          )
        )
        .children(
          h.div.class('text-muted-foreground flex items-baseline gap-2 text-xs').children(
            h.span
              .attrs({ role: 'img', 'aria-label': failed ? 'Launch failed' : 'Setting up' })
              .class(
                cn(
                  'inline-block size-2.5 shrink-0 translate-y-px self-center border',
                  failed
                    ? 'border-destructive bg-destructive'
                    : 'border-foreground animate-pulse border-dashed motion-reduce:animate-none'
                )
              ),
            h.span
              .class('min-w-0 flex-1 truncate')
              .children(`${launch.repoName} · ${launch.branch}`),
            h.span.class('shrink-0 tabular-nums').children(elapsedText(until - launch.startedAt)),
            failed &&
              h.button
                .attrs({ type: 'button', 'aria-label': `Dismiss ${launch.branch}` })
                .disabled(dismissing)
                .class(
                  buttonClass({
                    variant: 'ghost',
                    size: 'icon-sm',
                    className: '-my-1.5 self-center'
                  })
                )
                .on('click', ShellMessage.ClickedDismissLaunch({ id: launch.id }))
                .children('×')
          ),
          h.p.class('line-clamp-2 font-semibold break-words').children(launch.task),
          h.div
            .class(`${factLineClass} text-xs`)
            .children(
              failed
                ? h.span.class('text-destructive').children(launch.error ?? 'Launch failed')
                : h.span.children(statusText[launch.status]),
              failed && launch.preserved !== undefined && h.span.children(launch.preserved)
            )
        )
    )
}
