import { canMarkDone, isReopenable, isWaiting } from '#domain/SessionState'
import { PullRequest, VltraRow } from '#domain/Vltra'
import { relativeTime, sessionTitle } from '#domain/VltraFormat'
import { shortcutLabel } from '#domain/Keymap'
import { Effect, Schema, Stream } from 'effect'
import { Command, Mount, Subscription, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { PrBadge } from '../../components/PrBadge.ts'
import { StateMarker } from '../../components/StateMarker.ts'
import { buttonClass } from '../../kit/Button.ts'
import { cn } from '../../kit/ClassNames.ts'
import { Icon } from '../../kit/Icon.ts'
import { Sheet, sheetRow } from '../../kit/Sheet.ts'
import { AppRoute } from '../../routes.ts'
import { Vltra } from '../../vltra/services/Vltra.ts'
import { ChatEvent, ChatKeysSchema, inChat } from '../ChatFrame.ts'
import { RunRunePane } from '../RunePane.ts'
import { Sessions } from '../services/Sessions.ts'

export const PanelItemSchema = Schema.Struct({
  row: VltraRow,
  project: Schema.String,
  worktree: Schema.UndefinedOr(Schema.String)
})

export const SessionPanelEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  RequestedNewSession: {},
  /** OpenCode moved its chat to another session Vltra lists. */
  Followed: { sessionID: Schema.String },
  RequestedDone: { sessionID: Schema.String },
  RequestedSnooze: { sessionID: Schema.String },
  RequestedReopen: { sessionID: Schema.String },
  /** The chat bar's menu: copy this session's link in Vltra. */
  RequestedCopyLink: { sessionID: Schema.String }
})

export const SessionPanelMessage = UiSchema.TaggedEnum({
  ClickedRetry: {},
  ClickedTerminal: {},
  RuneUnavailable: {},
  UnsupportedBrowser: {},
  RequestedNewSession: {},
  LoadedChat: {},
  SignedOut: {},
  PairingRequired: {},
  CheckedPairing: { available: Schema.Boolean },
  ClickedConnect: {},
  FinishedPairing: { connected: Schema.Boolean },
  FollowedChat: { sessionID: Schema.String },
  ClickedClose: {},
  ClickedDone: {},
  ClickedSnooze: {},
  ClickedReopen: {},
  ClickedMenu: {},
  RequestedCloseMenu: {},
  ClickedMenuSnooze: {},
  ClickedMenuReopen: {},
  ClickedMenuCopyLink: {}
})

export class ToggleTerminal extends Command.Service<ToggleTerminal>()(
  'sessions/ToggleTerminal',
  {}
) {
  static readonly layer = this.toLayer(inChat(() => 'terminal'))
}

export class CheckPairing extends Command.Service<CheckPairing>()('sessions/CheckPairing', {
  success: SessionPanelMessage
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Vltra,
      vltra => () =>
        Effect.map(vltra.chatStatus, status =>
          SessionPanelMessage.CheckedPairing({ available: status === 'signedOut' })
        )
    )
  )
}

export class PairChat extends Command.Service<PairChat>()('sessions/PairChat', {
  success: SessionPanelMessage
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Vltra,
      vltra => () =>
        Effect.map(vltra.pairChat, connected => SessionPanelMessage.FinishedPairing({ connected }))
    )
  )
}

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
 * A session's panel: the Rune pane served by Vltra (API through the same-origin proxy)
 * under one slim toolbar: state, age and where it runs (project · worktree, its PR),
 * Reopen when done, toggle OpenCode's terminal, close. Messages,
 * asks, follow-ups and Stop all happen in the chat. Kept mounted across sessions (no key), so a
 * new session moves the one Rune pane instead of starting OpenCode again. Opening
 * it marks the latest run viewed in OpenCode when unread. Its `Sessions` is the shell's
 * (`ShellLayer`), so a test of the shell gives one in memory.
 */
export const SessionPanel = Html.component({
  name: 'SessionPanel',
  props: Schema.Struct({
    sessionID: Schema.String,
    /** Rune can open a confirmed ID directly while the live row is on its way. */
    created: Schema.Boolean,
    /** The row, when Vltra lists the session. */
    item: Schema.NullOr(PanelItemSchema),
    pr: Schema.NullOr(PullRequest),
    /** The sessions Vltra lists (the chat follows OpenCode to one of them). */
    listed: Schema.Array(Schema.String),
    /** What the chat's keys are weighed against (`forwardChatKeys`). */
    keys: ChatKeysSchema,
    /** The phone layout: the taller `ChatBar` instead of the toolbar. */
    phone: Schema.Boolean,
    now: Schema.Number
  }),
  model: Schema.Struct({
    chat: Schema.Literals([
      'loading',
      'loaded',
      'checking',
      'signedOut',
      'connecting',
      'failed',
      'unavailable',
      'unsupported'
    ]),
    menuOpen: Schema.Boolean
  }),
  message: SessionPanelMessage,
  events: SessionPanelEvents,
  restore: false
}).make({
  init: () => ({ chat: 'loading', menuOpen: false }),
  update: {
    ClickedRetry: $ => $.evolve({ chat: 'loading' }),
    ClickedTerminal: $ => $.evolve({}).run(ToggleTerminal.make({})),
    RuneUnavailable: $ => $.evolve({ chat: 'unavailable' }),
    PairingRequired: $ => $.evolve({ chat: 'signedOut' }),
    UnsupportedBrowser: $ => $.evolve({ chat: 'unsupported' }),
    RequestedNewSession: $ => $.emit(SessionPanelEvents.RequestedNewSession()),
    LoadedChat: $ => ($.model.chat === 'loading' ? $.evolve({ chat: 'loaded' }) : $.model),
    SignedOut: $ =>
      $.model.chat === 'loaded' || $.model.chat === 'loading'
        ? $.evolve({ chat: 'checking' }).run(CheckPairing.make({}))
        : $.model,
    CheckedPairing: ($, { available }) =>
      $.model.chat === 'checking'
        ? $.evolve({ chat: available ? 'signedOut' : 'unavailable' })
        : $.model,
    ClickedConnect: $ =>
      $.model.chat === 'signedOut' || $.model.chat === 'failed'
        ? $.evolve({ chat: 'connecting' }).run(PairChat.make({}))
        : $.model,
    FinishedPairing: ($, { connected }) => $.evolve({ chat: connected ? 'loading' : 'failed' }),
    FollowedChat: ($, { sessionID }) => $.emit(SessionPanelEvents.Followed({ sessionID })),
    ClickedClose: $ => $.emit(SessionPanelEvents.RequestedClose()),
    ClickedDone: $ => $.emit(SessionPanelEvents.RequestedDone({ sessionID: $.props.sessionID })),
    ClickedSnooze: $ =>
      $.emit(SessionPanelEvents.RequestedSnooze({ sessionID: $.props.sessionID })),
    ClickedReopen: $ =>
      $.emit(SessionPanelEvents.RequestedReopen({ sessionID: $.props.sessionID })),
    ClickedMenu: $ => $.evolve({ menuOpen: true }),
    RequestedCloseMenu: $ => $.evolve({ menuOpen: false }),
    ClickedMenuSnooze: $ =>
      $.evolve({ menuOpen: false }).emit(
        SessionPanelEvents.RequestedSnooze({ sessionID: $.props.sessionID })
      ),
    ClickedMenuReopen: $ =>
      $.evolve({ menuOpen: false }).emit(
        SessionPanelEvents.RequestedReopen({ sessionID: $.props.sessionID })
      ),
    ClickedMenuCopyLink: $ =>
      $.evolve({ menuOpen: false }).emit(
        SessionPanelEvents.RequestedCopyLink({ sessionID: $.props.sessionID })
      )
  },
  subscriptions: ({ props }) => {
    const idle = unreadRun(props.item?.row)

    return [
      idle !== undefined &&
        Subscription.make('viewed', [props.sessionID, idle], ([sessionID]) => markViewed(sessionID))
    ]
  },
  view: (h, model) => {
    const { sessionID, created, item, pr } = h.props
    const row = item?.row
    const title = row === undefined ? (created ? 'New session' : sessionID) : sessionTitle(row)
    // Keep the toolbar steady while Rune's title placeholder gives way to its inline editor.
    const showTitle = row === undefined || (model.chat !== 'loading' && model.chat !== 'loaded')

    return h.div.class('flex h-full min-h-0 flex-col').children(
      h.props.phone
        ? ChatBar(h, {
            title,
            showTitle,
            item,
            pr,
            now: h.props.now,
            doneKey: shortcutLabel(h.props.keys.keymap, 'done'),
            menuOpen: model.menuOpen
          })
        : h.div
            .class(
              'bg-background flex h-10 shrink-0 items-center justify-between gap-2 border-b pr-2'
            )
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
                h.h2
                  .class(showTitle ? 'min-w-0 truncate font-semibold' : 'sr-only')
                  .children(title),
                !showTitle && h.span.class('shrink-0 text-xs').children(runState(row, h.props.now)),
                item !== null && [
                  h.span
                    .attr('title', item.row.directory)
                    .class(
                      'text-muted-foreground max-w-1/2 min-w-[10ch] shrink-[100000] truncate text-xs'
                    )
                    .children(
                      item.worktree === undefined
                        ? item.project
                        : `${item.project} · ${item.worktree}`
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
                  h.button
                    .attrs({
                      type: 'button',
                      'aria-label': 'Toggle terminal',
                      title: 'Toggle terminal'
                    })
                    .class(`${ghostIcon} text-muted-foreground`)
                    .disabled(model.chat !== 'loaded')
                    .on('click', SessionPanelMessage.ClickedTerminal())
                    .children('>_')
                ],
                h.button
                  .attrs({ type: 'button', 'aria-label': 'Close panel' })
                  .class(`${ghostIcon} max-lg:hidden`)
                  .on('click', SessionPanelMessage.ClickedClose())
                  .children('×')
              )
            ),
      row === undefined && !created
        ? h.p
            .class('text-muted-foreground p-4')
            .children('This session is not listed in Vltra, so Vltra has no OpenCode link for it.')
        : model.chat === 'unsupported'
          ? h.p
              .attr('role', 'alert')
              .class('p-4')
              .children(
                'Chat requires WebAssembly. Update Safari, Firefox, Chrome or Edge and try again.'
              )
          : model.chat !== 'loading' && model.chat !== 'loaded' && model.chat !== 'checking'
            ? ChatPrompt(h, model.chat)
            : h.div.class('relative min-h-0 flex-1').children(
                model.chat === 'loading' && RuneSkeleton(h),
                h.iframe
                  .attrs({
                    title,
                    allow: 'clipboard-read; clipboard-write',
                    referrerpolicy: 'no-referrer'
                  })
                  .class('absolute inset-0 block size-full border-0')
                  .onMount(
                    RunRunePane({
                      sessionID,
                      listed: h.props.listed,
                      descendants: row?.children.map(child => child.id) ?? [],
                      keys: h.props.keys
                    }).pipe(
                      Mount.map(event =>
                        ChatEvent.$match(event, {
                          RuneUnavailable: () => SessionPanelMessage.RuneUnavailable(),
                          UnsupportedBrowser: () => SessionPanelMessage.UnsupportedBrowser(),
                          RequestedNewSession: () => SessionPanelMessage.RequestedNewSession(),
                          Loaded: () => SessionPanelMessage.LoadedChat(),
                          SignedOut: () => SessionPanelMessage.SignedOut(),
                          PairingRequired: () => SessionPanelMessage.PairingRequired(),
                          Followed: ({ sessionID: followed }) =>
                            SessionPanelMessage.FollowedChat({ sessionID: followed })
                        })
                      )
                    )
                  )
              )
    )
  }
})

/** Rune's apps/web shell skeleton, sized to the embedded pane (including narrow desktop splits). */
const RuneSkeleton = (h: H) =>
  h.div
    .attrs({ role: 'status', 'aria-label': 'Loading session' })
    .class('pointer-events-none absolute inset-0 @container')
    .children(
      h.div
        .attr('aria-hidden', 'true')
        .class(
          'border-hairline dark:bg-card absolute inset-2 flex flex-col overflow-hidden rounded-[10px] border bg-white @max-[768px]:inset-x-0.5'
        )
        .children(
          h.div
            .class(
              'border-hairline flex h-9 shrink-0 items-center justify-around border-b @min-[768px]:hidden'
            )
            .children(
              h.span.class('bg-muted h-2.5 w-12 rounded-lg'),
              h.span.class('bg-muted h-2.5 w-14 rounded-lg'),
              h.span.class('bg-muted h-2.5 w-10 rounded-lg')
            ),
          h.div
            .class('flex h-12 shrink-0 items-center justify-between px-4')
            .children(
              h.span.class('bg-muted h-2.5 w-33 rounded-lg'),
              h.span.class('bg-muted h-2.5 w-13 rounded-lg opacity-60')
            ),
          h.div
            .class(
              'border-hairline mx-auto mt-auto mb-3 flex h-22.5 w-[calc(100%-24px)] max-w-[720px] flex-col justify-between rounded-[12px] border p-2 pt-5 pl-4'
            )
            .children(
              h.span.class('bg-muted h-2.5 w-[32%] max-w-42 rounded-lg opacity-60'),
              h.div
                .class('flex items-center justify-between')
                .children(
                  h.span.class('bg-muted h-4.5 w-18 rounded-[5px] opacity-60'),
                  h.span.class('bg-muted size-7 rounded-[6px]')
                )
            )
        )
    )

const promptLabel = {
  unavailable: 'Retry',
  signedOut: 'Connect to OpenCode',
  connecting: 'Connecting…',
  failed: 'Try again'
}

/** Replace the frame, leaving the toolbar and selection in place. Remount with the current URL. */
const ChatPrompt = (h: H, chat: keyof typeof promptLabel) =>
  h.div
    .class('flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-4 text-center')
    .children(
      chat === 'failed' || chat === 'unavailable'
        ? h.p
            .attr('role', 'alert')
            .class('text-destructive')
            .children(chat === 'failed' ? 'Could not connect to OpenCode.' : 'Could not load Rune.')
        : h.p.children('This browser is signed out of OpenCode.'),
      h.button
        .attrs({ type: 'button', 'aria-live': 'polite' })
        .class(
          buttonClass({
            size: 'lg',
            className: 'bg-attention text-background font-semibold hover:bg-attention/90 md:h-11'
          })
        )
        .disabled(chat === 'connecting')
        .on(
          'click',
          chat === 'unavailable'
            ? SessionPanelMessage.ClickedRetry()
            : SessionPanelMessage.ClickedConnect()
        )
        .children(promptLabel[chat])
    )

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

type PanelItem = typeof PanelItemSchema.Type

type H = Html.H<typeof SessionPanelMessage.Type>

const runState = (row: VltraRow, now: number) =>
  `${stateWord(row)} ${relativeTime(row.activeAt, now)}`

/** `finished 12m · vltra · main · #318`: the state and its age, where it runs, the PR's number. */
const StateLine = (h: H, item: PanelItem, pr: PullRequest | null, now: number) => {
  const { row } = item

  const place = [
    runState(row, now),
    item.project,
    item.worktree,
    item.worktree === undefined ||
    pr === null ||
    pr.number === undefined ||
    pr.state === 'none' ||
    pr.state === 'unknown'
      ? undefined
      : `#${pr.number}`
  ].filter(part => part !== undefined)

  return h.p
    .attr('title', row.directory)
    .class(
      'text-muted-foreground mt-[3px] flex items-center gap-1.5 overflow-hidden text-[11.5px] leading-[1.3] whitespace-nowrap'
    )
    .children(
      StateMarker(h, {
        state: row.state,
        failed: row.outcome === 'failed',
        waiting: isWaiting(row)
      }),
      h.span.class('truncate').children(place.join(' · '))
    )
}

const barButton =
  'focus-visible:ring-ring/50 active:bg-accent/60 flex size-10 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px]'

/**
 * The open session's bar on the phone (the Next app's `ChatBar`), 60px: back (to the list), the
 * state and where it runs (`StateLine`), `Done` for a finished run, and `⋯` for the
 * rest: a sheet with Snooze… (finished), Reopen (done), Open in a new tab,
 * Copy link (this session in Vltra), then Cancel.
 */
const ChatBar = (
  h: H,
  options: {
    readonly title: string
    readonly showTitle: boolean
    readonly item: PanelItem | null
    readonly pr: PullRequest | null
    readonly now: number
    readonly doneKey: string
    readonly menuOpen: boolean
  }
) => {
  const { item } = options
  const row = item?.row

  return h.div
    .class('bg-background flex h-15 shrink-0 items-center gap-2.5 border-b pr-3 pl-2')
    .children(
      h.button
        .attrs({ type: 'button', 'aria-label': 'Back to Vltra' })
        .class(barButton)
        .on('click', SessionPanelMessage.ClickedClose())
        .children(Icon(h, 'chevronLeft', 'size-4.5 [stroke-width:1.6]')),
      h.div
        .class('min-w-0 flex-1')
        .children(
          h.h2
            .class(options.showTitle ? 'truncate text-sm leading-[1.3] font-semibold' : 'sr-only')
            .children(options.title),
          item !== null && StateLine(h, item, options.pr, options.now)
        ),
      row !== undefined &&
        canMarkDone(row) &&
        h.button
          .attrs({ type: 'button', title: `Mark done (${options.doneKey})` })
          .class(
            buttonClass({
              variant: 'default',
              className: 'h-10 gap-2 px-3.5 text-[13px] md:h-10 md:px-3.5 md:text-[13px]'
            })
          )
          .on('click', SessionPanelMessage.ClickedDone())
          .children(Icon(h, 'check', 'size-4.5 [stroke-width:1.6]'), 'Done'),
      row !== undefined && [
        h.button
          .attrs({ type: 'button', 'aria-label': 'More', 'aria-haspopup': 'dialog' })
          .class(cn(barButton, 'text-muted-foreground border'))
          .on('click', SessionPanelMessage.ClickedMenu())
          .children(Icon(h, 'ellipsis', 'size-4.5 [stroke-width:1.6]')),
        Sheet(h, {
          key: 'menu',
          open: options.menuOpen,
          title: 'Session',
          cancel: true,
          onRequestedClose: SessionPanelMessage.RequestedCloseMenu(),
          children: [
            h.nav
              .attr('aria-label', 'Session actions')
              .class('flex flex-col')
              .children(
                row.state === 'finished' &&
                  h.button
                    .attr('type', 'button')
                    .class(sheetRow)
                    .on('click', SessionPanelMessage.ClickedMenuSnooze())
                    .children('Snooze…'),
                isReopenable(row) &&
                  h.button
                    .attr('type', 'button')
                    .class(sheetRow)
                    .on('click', SessionPanelMessage.ClickedMenuReopen())
                    .children('Reopen'),
                h.a
                  .attrs({
                    href: AppRoute.print(AppRoute.Dashboard({ search: { session: row.id } })),
                    target: '_blank',
                    rel: 'noreferrer'
                  })
                  .class(sheetRow)
                  .on('click', SessionPanelMessage.RequestedCloseMenu())
                  .children('Open in a new tab'),
                h.button
                  .attr('type', 'button')
                  .class(sheetRow)
                  .on('click', SessionPanelMessage.ClickedMenuCopyLink())
                  .children('Copy link')
              )
          ]
        })
      ]
    )
}
