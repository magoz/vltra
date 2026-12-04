'use client'

import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ChatBar } from '@/app/chat-bar'
import { autoFocusComposer, focusComposer } from '@/app/chat-composer'
import { useChatFrame } from '@/app/chat-keys'
import { scrollChat, scrollChatToEnd } from '@/app/chat-scroll'
import { holdFocusFromKeyboard } from '@/app/keyboard-focus'
import { ChatMove, chatMove, showInChat } from '@/app/chat-navigation'
import { useCloseDoneTabs } from '@/app/chat-tabs'
import { useReviveTerminal } from '@/app/chat-terminal'
import { useVltra } from '@/app/vltra-context'
import { sessionTitle } from '@/app/vltra-format'
import { useVltraActions } from '@/app/vltra-actions'
import { HandledButton, ReopenButton } from '@/app/handled-button'
import { useLauncher } from '@/app/launcher-context'
import { isReopenable } from '@/app/session-row'
import { SnoozeButton } from '@/app/snooze-dialog'
import { StateMarker } from '@/app/state-marker'
import { useHandled } from '@/app/use-handled'
import { useKeys } from '@/app/use-keys'
import { usePhoneLayout } from '@/app/use-phone-layout'
import { PrBadge } from '@/app/worktree-badges'
import { Button } from '@/components/ui/button'
import { boardRow } from '@/lib/data/vltra/board'
import type { BoardRow } from '@/lib/data/vltra/board'
import { worktreeAt } from '@/lib/data/vltra/checkouts'
import { canMarkDone, isWaiting } from '@/lib/data/vltra/state'

/**
 * Opening a session's panel marks its latest run viewed in OpenCode (its own unread dots). Vltra
 * state never depends on it.
 */
function useMarkViewed(sessionID: string, row: BoardRow['row'] | undefined) {
  const actions = useVltraActions()
  const idle = row?.idle
  const unread = idle !== undefined && (row?.viewed === undefined || row.viewed < idle)

  useEffect(() => {
    if (!unread) return

    actions.markViewed({ sessionID }).catch(() => {
      // Only OpenCode's unread dots depend on it; the next open tries again.
    })
  }, [actions, sessionID, idle, unread])
}

/**
 * `e` (the user's `done`) marks the open session done when it is finished (or only waits on
 * background scripts), like its `✔ Done`, on Projects and Stats; Agents binds its own (the cursor's
 * session first, then the next opens). While typing, after the leader (`leader-keys.ts`).
 */
function useDoneKey(row: BoardRow['row'] | undefined) {
  const { markHandled } = useHandled()
  const { nav } = useVltra()
  const done = row !== undefined && canMarkDone(row) ? row.id : undefined

  useKeys({
    done: nav.screen === 'agents' || done === undefined ? undefined : () => markHandled(done)
  })
}

/**
 * `i` (the user's `insert`) puts the caret in the chat's composer (back after `Escape`); `u` / `d`
 * scroll its conversation half a page (`scrollChat`), `G` to the latest (`scrollChatToEnd`). While typing, after the leader. Not in
 * dialogs.
 */
function useChatKeys(frame: RefObject<HTMLIFrameElement | null>) {
  const scroll = (direction: 1 | -1) => {
    if (frame.current !== null) scrollChat(frame.current, direction)
  }

  useKeys({
    insert: () => {
      if (frame.current !== null) focusComposer(frame.current)
    },
    scrollUp: () => scroll(-1),
    scrollDown: () => scroll(1),
    scrollEnd: () => {
      if (frame.current !== null) scrollChatToEnd(frame.current)
    }
  })
}

/**
 * A session opened from the keyboard leaves the focus in Vltra, away from the chat's composer
 * (`holdFocusFromKeyboard`), so the next key is Vltra's; one opened with a click gets the caret.
 */
function useKeyboardFocusHold(frame: RefObject<HTMLIFrameElement | null>, sessionID: string) {
  useEffect(() => {
    const element = frame.current

    if (element === null) return

    return holdFocusFromKeyboard(element)
  }, [frame, sessionID])
}

/**
 * Moves the chat to `url` when the open session changes (`showInChat`: inside OpenCode's router
 * once it has loaded), focusing the new session's composer like a first load does. Returns the
 * session the chat was last sent to (or followed to, `useFollowChat`).
 */
function useChatSession(
  frame: RefObject<HTMLIFrameElement | null>,
  sessionID: string,
  url: string
): RefObject<string> {
  const shown = useRef(sessionID)

  useEffect(() => {
    const element = frame.current

    if (element === null || shown.current === sessionID) return

    shown.current = sessionID

    if (showInChat(element, url) === 'loading') return

    return autoFocusComposer(element, true)
  }, [frame, sessionID, url])

  return shown
}

/** How often the chat's URL is read (`useFollowChat`). */
const followInterval = 250

/**
 * Keeps the open session the one on screen when OpenCode moves the chat itself (its tabs and
 * links, the next tab after an archive): Vltra opens that session too (replacing the history
 * entry), or closes the panel when OpenCode went home with no tab left (`chatMove`). OpenCode's
 * router moves with `history.pushState`, which fires no event, so the frame's URL is read every
 * `followInterval`.
 */
function useFollowChat(
  frame: RefObject<HTMLIFrameElement | null>,
  shown: RefObject<string>,
  onClose: () => void
) {
  const { view, selection } = useVltra()
  const latest = useRef({ rows: view.rows, select: selection.select, onClose })

  useEffect(() => {
    latest.current = { rows: view.rows, select: selection.select, onClose }
  })

  useEffect(() => {
    let last = frame.current?.contentDocument?.URL ?? 'about:blank'

    const timer = window.setInterval(() => {
      const href = frame.current?.contentDocument?.URL

      if (href === undefined || href === last) return

      const from = last

      last = href

      const { rows, select, onClose: close } = latest.current

      ChatMove.$match(
        chatMove(from, href, shown.current, id => rows.has(id)),
        {
          Follow: ({ sessionID }) => {
            shown.current = sessionID
            select(sessionID)
          },
          Close: close,
          Stay: () => undefined
        }
      )
    }, followInterval)

    return () => window.clearInterval(timer)
  }, [frame, shown])
}

/**
 * OpenCode's own web UI for the session (`row.links.web`), framed. Served from Vltra's origin
 * (`proxy.ts`), so a browser paired once there (`opencode pair`) stays signed in and the keys
 * pressed in the chat that it does not own reach Vltra (`useChatFrame`). OpenCode has no embed
 * mode, so its full app chrome shows; done sessions leave its tab strip (`useCloseDoneTabs`). One
 * frame for every session: `src` is the first, then `useChatSession` moves it, as a new frame
 * would start the whole app again (a second and more); when OpenCode moves it, Vltra follows
 * (`useFollowChat`).
 */
function OpenCodeChat({
  sessionID,
  url,
  title,
  onClose
}: {
  readonly sessionID: string
  readonly url: string
  readonly title: string
  readonly onClose: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  useKeyboardFocusHold(frame, sessionID)
  const loaded = useChatFrame(frame)
  const [src] = useState(url)

  useChatKeys(frame)
  const shown = useChatSession(frame, sessionID, url)
  useFollowChat(frame, shown, onClose)
  useCloseDoneTabs(frame, loaded, sessionID, url)
  useReviveTerminal(frame, loaded)

  return (
    <div className="relative min-h-0 flex-1">
      {loaded ? null : (
        <div className="text-muted-foreground pointer-events-none absolute inset-x-0 top-0 z-10 space-y-2 p-4">
          <p aria-busy="true">Loading OpenCode…</p>
          <p className="text-xs break-words">
            Not signed in? Pair this browser once:{' '}
            <code className="text-foreground">opencode pair --url {new URL(url).origin}</code>
          </p>
        </div>
      )}
      <iframe
        ref={frame}
        src={src}
        title={title}
        allow="clipboard-read; clipboard-write"
        referrerPolicy="no-referrer"
        className="absolute inset-0 block size-full border-0"
      />
    </div>
  )
}

/**
 * Vltra's own action on the session, then the ways out. `✔ Done` only below `lg`, where the
 * session fills the screen; on desktop the card beside the chat has its own. Reopen everywhere.
 */
function ToolbarActions({ row }: { readonly row: BoardRow['row'] }) {
  return (
    <>
      {row.state === 'finished' ? (
        <SnoozeButton sessionID={row.id} size="sm" className="lg:hidden" />
      ) : null}
      {canMarkDone(row) ? (
        <HandledButton sessionID={row.id} size="sm" className="lg:hidden" />
      ) : null}
      {isReopenable(row) ? <ReopenButton sessionID={row.id} size="sm" /> : null}
      {/* `ocb://` is handled by the Mac URL-scheme app only; touch devices cannot open it. */}
      <a
        href={row.links.terminal}
        aria-label="Open in terminal"
        title="Open in terminal"
        className="text-muted-foreground hover:text-foreground px-2 pointer-coarse:hidden"
      >
        &gt;_
      </a>
      <a
        href={row.links.web}
        target="_blank"
        rel="noreferrer"
        aria-label="Open in new tab"
        title="Open in new tab"
        className="text-muted-foreground hover:text-foreground px-2"
      >
        ↗
      </a>
    </>
  )
}

/**
 * Where the session runs, beside its title: the project, then the worktree and its PR (as on its
 * card), muted. When the toolbar is narrow it shrinks first (the huge shrink factor, down to
 * 10ch) and never takes more than half, so the title truncates last.
 */
function Location({ item }: { readonly item: BoardRow }) {
  const { list } = useLauncher()
  const pr = item.worktree === undefined ? undefined : worktreeAt(list, item.row.directory)?.pr

  return (
    <>
      <span
        title={item.row.directory}
        className="text-muted-foreground max-w-1/2 min-w-[10ch] shrink-[100000] truncate text-xs"
      >
        {item.worktree === undefined ? item.project : `${item.project} · ${item.worktree}`}
      </span>
      {pr === undefined ? null : <PrBadge pr={pr} link className="shrink-0 text-xs" />}
    </>
  )
}

/**
 * How long a session that left Vltra's list keeps its panel: an archive in the chat can reach Vltra
 * before `useFollowChat` sees OpenCode move to its next tab, which then opens instead.
 */
const goneGrace = 1000

/**
 * Closes the panel when its session leaves Vltra's list while open (archived in the chat with no
 * other tab for OpenCode to move to, deleted), after `goneGrace`. One never listed (a deep
 * link) keeps the panel and its note.
 */
function useCloseWhenGone(sessionID: string, listed: boolean, onClose: () => void) {
  const seen = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (listed) {
      seen.current = sessionID

      return
    }

    if (seen.current !== sessionID) return

    const timer = window.setTimeout(() => {
      seen.current = undefined
      onClose()
    }, goneGrace)

    return () => window.clearTimeout(timer)
  }, [sessionID, listed, onClose])
}

type SessionPanelProps = {
  readonly sessionID: string
  /** The row, when Vltra lists the session. */
  readonly item: BoardRow | undefined
  readonly onClose: () => void
}

/**
 * A session's panel: OpenCode's chat (its web UI in an iframe) under one slim toolbar (state,
 * title and where it runs, Handled or Reopen, open in the terminal or a new tab, close; on the
 * phone the taller `ChatBar`: back, title over state and place, Done, a menu). Messages,
 * asks, follow-ups and Stop all happen in the chat. It fills its container: the split beside the
 * Projects and Stats (`SessionSplit`), or Agents' pane (full screen on the phone either way).
 * Callers keep it mounted across sessions (no `key`), so a new session moves the one chat frame
 * (`OpenCodeChat`) instead of starting OpenCode again; closing drops it.
 */
export function SessionPanel({ sessionID, item, onClose }: SessionPanelProps) {
  const row = item?.row
  const title = row === undefined ? sessionID : sessionTitle(row)
  const phone = usePhoneLayout()

  useMarkViewed(sessionID, row)
  useDoneKey(row)
  useCloseWhenGone(sessionID, row !== undefined, onClose)

  return (
    <div className="flex h-full min-h-0 flex-col">
      {phone ? (
        <ChatBar title={title} item={item} onClose={onClose} />
      ) : (
        <div className="bg-background flex h-10 shrink-0 items-center justify-between gap-2 border-b pr-2">
          <div className="flex min-w-0 items-center gap-2 lg:pl-4">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Back to Vltra"
              className="ml-1 lg:hidden"
              onClick={onClose}
            >
              ‹
            </Button>
            {row === undefined ? null : (
              <StateMarker
                state={row.state}
                failed={row.outcome === 'failed'}
                waiting={isWaiting(row)}
              />
            )}
            <h2 className="min-w-0 truncate font-semibold">{title}</h2>
            {item === undefined ? null : <Location item={item} />}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {row === undefined ? null : <ToolbarActions row={row} />}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close panel"
              className="max-lg:hidden"
              onClick={onClose}
            >
              ×
            </Button>
          </div>
        </div>
      )}
      {row === undefined ? (
        <p className="text-muted-foreground p-4">
          This session is not listed in Vltra, so Vltra has no OpenCode link for it.
        </p>
      ) : (
        <OpenCodeChat sessionID={sessionID} url={row.links.web} title={title} onClose={onClose} />
      )}
    </div>
  )
}

/**
 * The open session (`?session=`) docked beside a page (Projects, Stats): its chat on the right
 * from `lg`, `min(52rem, 42vw)` wide, while the page narrows beside it and stays clickable; full
 * screen below `lg`. Nothing when no session is open.
 */
export function SessionSplit() {
  const { view, selection } = useVltra()
  const { selected } = selection

  if (selected === undefined) return null

  const row = view.rows.get(selected)

  return (
    <section
      aria-label="Session"
      className="bg-background flex min-h-0 min-w-0 flex-col max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:pb-[env(safe-area-inset-bottom)] lg:w-[min(52rem,42vw)] lg:shrink-0 lg:border-l"
    >
      <SessionPanel
        sessionID={selected}
        item={row === undefined ? undefined : boardRow(view, row)}
        onClose={selection.close}
      />
    </section>
  )
}
