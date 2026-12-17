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
import { Vltra } from '../../vltra/services/Vltra.ts'
import { ChatEvent, ChatKeysSchema, RunChatFrame } from '../ChatFrame.ts'
import { RunRunePane } from '../RunePane.ts'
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
  RequestedReopen: { sessionID: Schema.String },
  /** The chat bar's menu: copy this session's link in Vltra. */
  RequestedCopyLink: { sessionID: Schema.String }
})

export const SessionPanelMessage = UiSchema.TaggedEnum({
  ToggledChat: {},
  RuneUnavailable: {},
  WriteFailed: {},
  DismissedFailure: {},
  LoadedChat: {},
  ChangedConnectionForm: { visible: Schema.Boolean },
  CheckedPairing: { available: Schema.Boolean },
  ClickedConnect: {},
  FinishedPairing: { connected: Schema.Boolean },
  ClickedManualPairing: {},
  FollowedChat: { sessionID: Schema.String },
  WentHomeChat: {},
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

export class CheckPairing extends Command.Service<CheckPairing>()('sessions/CheckPairing', {
  success: SessionPanelMessage
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Vltra,
      vltra => () =>
        Effect.map(vltra.canPairChat, available =>
          SessionPanelMessage.CheckedPairing({ available })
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

declare global {
  interface ImportMetaEnv {
    readonly VLTRA_RUNE?: boolean
  }
}

const hasRune = import.meta.env.VLTRA_RUNE === true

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
      'manual'
    ]),
    menuOpen: Schema.Boolean,
    rune: Schema.Boolean,
    failedSession: Schema.NullOr(Schema.String)
  }),
  message: SessionPanelMessage,
  events: SessionPanelEvents,
  restore: false
}).make({
  init: () => ({ chat: 'loading', menuOpen: false, rune: hasRune, failedSession: null }),
  update: {
    ToggledChat: $ =>
      $.evolve({ rune: !$.model.rune, menuOpen: false, chat: 'loading', failedSession: null }),
    RuneUnavailable: $ => $.evolve({ rune: false, chat: 'loading' }),
    WriteFailed: $ => $.evolve({ failedSession: $.props.sessionID }),
    DismissedFailure: $ => $.evolve({ failedSession: null }),
    LoadedChat: $ => ($.model.chat === 'loading' ? $.evolve({ chat: 'loaded' }) : $.model),
    ChangedConnectionForm: ($, { visible }) => {
      const { chat } = $.model

      if (!visible && (chat === 'checking' || chat === 'manual'))
        return $.evolve({ chat: 'loaded' })

      return visible && (chat === 'loaded' || chat === 'loading')
        ? $.evolve({ chat: 'checking' }).run(CheckPairing.make({}))
        : $.model
    },
    CheckedPairing: ($, { available }) =>
      $.model.chat === 'checking'
        ? $.evolve({ chat: available ? 'signedOut' : 'manual' })
        : $.model,
    ClickedConnect: $ =>
      $.model.chat === 'signedOut' || $.model.chat === 'failed'
        ? $.evolve({ chat: 'connecting' }).run(PairChat.make({}))
        : $.model,
    FinishedPairing: ($, { connected }) => $.evolve({ chat: connected ? 'loading' : 'failed' }),
    ClickedManualPairing: $ => $.evolve({ chat: 'manual' }),
    FollowedChat: ($, { sessionID }) => $.emit(SessionPanelEvents.Followed({ sessionID })),
    WentHomeChat: $ => $.emit(SessionPanelEvents.RequestedClose()),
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
    const { sessionID, item, pr } = h.props
    const row = item?.row
    const title = row === undefined ? sessionID : sessionTitle(row)

    const supported =
      model.chat !== 'manual' &&
      row !== undefined &&
      row.permissions.length === row.pending.permissions &&
      row.forms.length === row.pending.forms &&
      !row.forms.some(form =>
        form.fields.some(field => field.type === 'external' || field.when?.length)
      )

    const rune = supported && model.rune

    const toggle = hasRune && supported ? (rune ? 'Full UI' : 'Rune') : undefined

    return h.div.class('flex h-full min-h-0 flex-col').children(
      h.props.phone
        ? ChatBar(h, {
            title,
            toggle,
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
                h.h2.class('min-w-0 truncate font-semibold').children(title),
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
                toggle !== undefined &&
                  h.button
                    .attr('type', 'button')
                    .class(
                      buttonClass({
                        variant: 'ghost',
                        size: 'sm',
                        className: 'text-muted-foreground'
                      })
                    )
                    .on('click', SessionPanelMessage.ToggledChat())
                    .children(toggle),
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
        : model.chat === 'signedOut' || model.chat === 'connecting' || model.chat === 'failed'
          ? PairingPrompt(h, model.chat)
          : h.div.class('relative min-h-0 flex-1').children(
              model.chat === 'loading' &&
                h.div
                  .class(
                    'text-muted-foreground pointer-events-none absolute inset-x-0 top-0 z-10 p-4'
                  )
                  .children(h.p.attr('aria-busy', 'true').children('Loading OpenCode…')),
              model.failedSession === sessionID &&
                h.div
                  .attr('role', 'alert')
                  .class(
                    'bg-background text-destructive absolute inset-x-0 top-0 z-10 flex justify-between border-b p-3 text-xs'
                  )
                  .children(
                    'Could not confirm the action. Check the session before retrying.',
                    h.button
                      .attr('type', 'button')
                      .on('click', SessionPanelMessage.DismissedFailure())
                      .children('Dismiss')
                  ),
              rune
                ? h.canvas
                    .attrs({ id: 'vltra-pane', 'aria-label': title, tabindex: '0' })
                    .class('absolute inset-0 block size-full')
                    .onMount(
                      RunRunePane({
                        sessionID,
                        running: row.running,
                        idle: row.idle,
                        permissions: row.permissions.map(ask => ask.id),
                        forms: row.forms.map(form => form.id)
                      }).pipe(
                        Mount.map(notice => {
                          switch (notice) {
                            case 'ready':
                              return SessionPanelMessage.LoadedChat()
                            case 'signedOut':
                              return SessionPanelMessage.ChangedConnectionForm({ visible: true })
                            case 'fallback':
                              return SessionPanelMessage.RuneUnavailable()
                            case 'writeFailed':
                              return SessionPanelMessage.WriteFailed()
                            case 'accepted':
                              return SessionPanelMessage.DismissedFailure()
                          }
                        })
                      )
                    )
                : h.iframe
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
                            ConnectionFormChanged: ({ visible }) =>
                              SessionPanelMessage.ChangedConnectionForm({ visible }),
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

const pairingLabel = {
  signedOut: 'Connect to OpenCode',
  connecting: 'Connecting…',
  failed: 'Try again'
}

/** Replace the frame, leaving the toolbar and selection in place. Remount with the current URL. */
const PairingPrompt = (h: H, chat: keyof typeof pairingLabel) =>
  h.div
    .class('flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-4 text-center')
    .children(
      chat === 'failed'
        ? h.p
            .attr('role', 'alert')
            .class('text-destructive')
            .children('Could not connect to OpenCode.')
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
        .on('click', SessionPanelMessage.ClickedConnect())
        .children(pairingLabel[chat]),
      chat === 'failed' &&
        h.button
          .attr('type', 'button')
          .class(buttonClass({ variant: 'link', size: 'lg' }))
          .on('click', SessionPanelMessage.ClickedManualPairing())
          .children('Pair manually')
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

/** `finished 12m · vltra · main · #318`: the state and its age, where it runs, the PR's number. */
const StateLine = (h: H, item: PanelItem, pr: PullRequest | null, now: number) => {
  const { row } = item

  const place = [
    `${stateWord(row)} ${relativeTime(row.activeAt, now)}`,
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
 * title over its state and where it runs (`StateLine`), `Done` for a finished run, and `⋯` for the
 * rest: a sheet with Snooze… (finished), Reopen (done), Open in a new tab (OpenCode's own page),
 * Copy link (this session in Vltra), then Cancel.
 */
const ChatBar = (
  h: H,
  options: {
    readonly title: string
    readonly item: PanelItem | null
    readonly pr: PullRequest | null
    readonly now: number
    readonly doneKey: string
    readonly menuOpen: boolean
    readonly toggle: string | undefined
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
          h.h2.class('truncate text-sm leading-[1.3] font-semibold').children(options.title),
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
                options.toggle !== undefined &&
                  h.button
                    .attr('type', 'button')
                    .class(sheetRow)
                    .on('click', SessionPanelMessage.ToggledChat())
                    .children(options.toggle),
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
                  .attrs({ href: row.links.web, target: '_blank', rel: 'noreferrer' })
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
