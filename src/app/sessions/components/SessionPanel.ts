import { canMarkDone, isReopenable, isWaiting } from '#domain/SessionState'
import { PullRequest, VltraRow } from '#domain/Vltra'
import { sessionTitle } from '#domain/VltraFormat'
import { Effect, Schema, Stream } from 'effect'
import { Mount, Subscription, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { PrBadge } from '../../components/PrBadge.ts'
import { StateMarker } from '../../components/StateMarker.ts'
import { buttonClass } from '../../kit/Button.ts'
import { ChatEvent, ChatKeysSchema, RunChatFrame } from '../ChatFrame.ts'
import { Sessions } from '../services/Sessions.ts'

export const PanelItemSchema = Schema.Struct({
  row: VltraRow,
  project: Schema.String,
  worktree: Schema.UndefinedOr(Schema.String)
})

export const SessionPanelEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  /** OpenCode moved its chat to another session Vltra lists. */
  Followed: { sessionID: Schema.String },
  RequestedDone: { sessionID: Schema.String },
  RequestedSnooze: { sessionID: Schema.String },
  RequestedReopen: { sessionID: Schema.String }
})

const SessionPanelMessage = UiSchema.TaggedEnum({
  LoadedChat: {},
  FollowedChat: { sessionID: Schema.String },
  WentHomeChat: {},
  ClickedClose: {},
  ClickedDone: {},
  ClickedSnooze: {},
  ClickedReopen: {}
})

const ghostIcon = buttonClass({ variant: 'ghost', size: 'icon-sm' })

const outlineSm = (className?: string) => buttonClass({ variant: 'outline', size: 'sm', className })

/** Unread in OpenCode: its latest run ended after it was last viewed. */
const unreadRun = (row: VltraRow | undefined): number | undefined =>
  row?.idle !== undefined && (row.viewed === undefined || row.viewed < row.idle)
    ? row.idle
    : undefined

/** OpenCode's read marker, written once per run opened unread (its unread dots only). */
const markViewed = (sessionID: string) =>
  Stream.fromEffect(
    Effect.gen(function* () {
      const sessions = yield* Sessions

      // Only OpenCode's unread dots depend on it; the next open tries again.
      yield* Effect.ignore(sessions.markViewed(sessionID))
    })
  ).pipe(Stream.drain)

/**
 * A session's panel (DESIGN.md "Session panel"): OpenCode's chat (its web UI, same-origin through
 * the proxy) under one slim toolbar: state, title and where it runs (project · worktree, its PR),
 * Reopen when done, open in the terminal (`ocb://`, fine pointers) or a new tab, close. Messages,
 * asks, follow-ups and Stop all happen in the chat. Kept mounted across sessions (no key), so a
 * new session moves the one chat frame (`RunChatFrame`) instead of starting OpenCode again. Opening
 * it marks the latest run viewed in OpenCode when unread. Its `Sessions` is the shell's
 * (`ShellLayer`), so a test of the shell gives one in memory.
 */
export const SessionPanel = Html.component({
  name: 'SessionPanel',
  props: Schema.Struct({
    sessionID: Schema.String,
    /** The row, when Vltra lists the session. */
    item: Schema.NullOr(PanelItemSchema),
    pr: Schema.NullOr(PullRequest),
    /** The sessions Vltra lists (the chat follows OpenCode to one of them). */
    listed: Schema.Array(Schema.String),
    /** Done sessions other than this one: their tabs leave OpenCode's tab strip. */
    done: Schema.Array(Schema.String),
    /** What the chat's keys are weighed against (`RunChatFrame`, `forwardChatKeys`). */
    keys: ChatKeysSchema
  }),
  model: Schema.Struct({ loaded: Schema.Boolean }),
  message: SessionPanelMessage,
  events: SessionPanelEvents,
  restore: false
}).make({
  init: () => ({ loaded: false }),
  update: {
    LoadedChat: $ => $.evolve({ loaded: true }),
    FollowedChat: ($, { sessionID }) => $.emit(SessionPanelEvents.Followed({ sessionID })),
    WentHomeChat: $ => $.emit(SessionPanelEvents.RequestedClose()),
    ClickedClose: $ => $.emit(SessionPanelEvents.RequestedClose()),
    ClickedDone: $ => $.emit(SessionPanelEvents.RequestedDone({ sessionID: $.props.sessionID })),
    ClickedSnooze: $ =>
      $.emit(SessionPanelEvents.RequestedSnooze({ sessionID: $.props.sessionID })),
    ClickedReopen: $ => $.emit(SessionPanelEvents.RequestedReopen({ sessionID: $.props.sessionID }))
  },
  subscriptions: ({ props }) => {
    const idle = unreadRun(props.item?.row)

    return [
      idle !== undefined &&
        Subscription.make('viewed', [props.sessionID, idle], ([sessionID]) => markViewed(sessionID))
    ]
  },
  view: (h, model) => {
    const { sessionID, item, pr } = h.props
    const row = item?.row
    const title = row === undefined ? sessionID : sessionTitle(row)

    return h.div.class('flex h-full min-h-0 flex-col').children(
      h.div
        .class('bg-background flex h-10 shrink-0 items-center justify-between gap-2 border-b pr-2')
        .children(
          h.div.class('flex min-w-0 items-center gap-2 lg:pl-4').children(
            h.button
              .attrs({ type: 'button', 'aria-label': 'Back to Vltra' })
              .class(`${ghostIcon} ml-1 lg:hidden`)
              .on('click', SessionPanelMessage.ClickedClose())
              .children('‹'),
            row !== undefined &&
              StateMarker(h, {
                state: row.state,
                failed: row.outcome === 'failed',
                waiting: isWaiting(row)
              }),
            h.h2.class('min-w-0 truncate font-semibold').children(title),
            item !== null && [
              h.span
                .attr('title', item.row.directory)
                .class(
                  'text-muted-foreground max-w-1/2 min-w-[10ch] shrink-[100000] truncate text-xs'
                )
                .children(
                  item.worktree === undefined ? item.project : `${item.project} · ${item.worktree}`
                ),
              pr !== null && PrBadge(h, { pr, link: true, className: 'shrink-0 text-xs' })
            ]
          ),
          h.div.class('flex shrink-0 items-center gap-1').children(
            row !== undefined && [
              row.state === 'finished' &&
                h.button
                  .attr('type', 'button')
                  .class(outlineSm('lg:hidden'))
                  .on('click', SessionPanelMessage.ClickedSnooze())
                  .children('Snooze'),
              canMarkDone(row) &&
                h.button
                  .attr('type', 'button')
                  .class(outlineSm('lg:hidden'))
                  .on('click', SessionPanelMessage.ClickedDone())
                  .children(h.span.attr('aria-hidden', 'true').children('✔'), 'Done'),
              isReopenable(row) &&
                h.button
                  .attr('type', 'button')
                  .class(outlineSm('relative z-10'))
                  .on('click', SessionPanelMessage.ClickedReopen())
                  .children('Reopen'),
              // `ocb://` is handled by the Mac URL-scheme app only; touch devices cannot open it.
              h.a
                .attrs({
                  href: row.links.terminal,
                  'aria-label': 'Open in terminal',
                  title: 'Open in terminal'
                })
                .class('text-muted-foreground hover:text-foreground px-2 pointer-coarse:hidden')
                .children('>_'),
              h.a
                .attrs({
                  href: row.links.web,
                  target: '_blank',
                  rel: 'noreferrer',
                  'aria-label': 'Open in new tab',
                  title: 'Open in new tab'
                })
                .class('text-muted-foreground hover:text-foreground px-2')
                .children('↗')
            ],
            h.button
              .attrs({ type: 'button', 'aria-label': 'Close panel' })
              .class(`${ghostIcon} max-lg:hidden`)
              .on('click', SessionPanelMessage.ClickedClose())
              .children('×')
          )
        ),
      row === undefined
        ? h.p
            .class('text-muted-foreground p-4')
            .children('This session is not listed in Vltra, so Vltra has no OpenCode link for it.')
        : h.div.class('relative min-h-0 flex-1').children(
            !model.loaded &&
              h.div
                .class(
                  'text-muted-foreground pointer-events-none absolute inset-x-0 top-0 z-10 space-y-2 p-4'
                )
                .children(
                  h.p.attr('aria-busy', 'true').children('Loading OpenCode…'),
                  h.p
                    .class('text-xs break-words')
                    .children(
                      'Not signed in? Pair this browser once: ',
                      h.code
                        .class('text-foreground')
                        .children(`opencode pair --url ${originOf(row.links.web)}`)
                    )
                ),
            h.iframe
              .attrs({
                title,
                allow: 'clipboard-read; clipboard-write',
                referrerpolicy: 'no-referrer'
              })
              .class('absolute inset-0 block size-full border-0')
              .onMount(
                RunChatFrame({
                  sessionID,
                  url: row.links.web,
                  listed: h.props.listed,
                  done: h.props.done,
                  keys: h.props.keys
                }).pipe(
                  Mount.map(event =>
                    ChatEvent.$match(event, {
                      Loaded: () => SessionPanelMessage.LoadedChat(),
                      Followed: ({ sessionID: followed }) =>
                        SessionPanelMessage.FollowedChat({ sessionID: followed }),
                      WentHome: () => SessionPanelMessage.WentHomeChat()
                    })
                  )
                )
              )
          )
    )
  }
})

/** The page's origin for a chat URL (the pairing hint): Vltra's own. */
const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : url)
