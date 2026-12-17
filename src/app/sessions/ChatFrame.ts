import { ChatMove, chatMove, isChatRoute } from '#domain/ChatRoute'
import { KeymapSchema, leaderTimeout } from '#domain/Keymap'
import { Context, Data, Effect, Layer, Option, Queue, Ref, Schema, Stream } from 'effect'
import { Mount } from 'effect/ui'
import { autoFocusComposer, focusComposer } from './ChatComposer.ts'
import { scrollChat, scrollChatToEnd } from './ChatScroll.ts'
import { forwardChatKeys } from './ChatKeys.ts'
import { holdFocusFromKeyboard } from './KeyboardFocus.ts'

// The session panel's OpenCode chat, a same-origin iframe (DESIGN.md "Session panel"): what the
// Next app's `session-panel.tsx` hooks do to it (`chat-navigation.ts`' `showInChat`,
// `useFollowChat`, `chat-tabs.ts`' `useCloseDoneTabs`, `chat-composer.ts`' focus on load,
// `chat-keys.ts`' forwarded keys, `keyboard-focus.ts`' hold), as one mount.

/**
 * The chat frame on screen, if any, for the shell's keys that act in it (`i`, `u`, `d`, `G`): the
 * mount sets it while it runs. The shell provides it, so its Commands and the panel share one.
 */
export type ChatKey = 'i' | 'u' | 'd' | 'G'

type ChatSurface = (key: ChatKey) => void

export class OpenChat extends Context.Service<
  OpenChat,
  { readonly surface: Ref.Ref<Option.Option<ChatSurface>> }
>()('sessions/OpenChat') {
  static readonly layer = Layer.effect(
    OpenChat,
    Effect.map(Ref.make(Option.none<ChatSurface>()), surface => OpenChat.of({ surface }))
  )
}

/** What the chat's keys are weighed against (`ChatKeys.ts`' `ChatKeyContext`). */
export const ChatKeysSchema = Schema.Struct({
  keymap: KeymapSchema,
  installed: Schema.Boolean,
  mac: Schema.Boolean,
  /** The leader is waiting for its key. */
  leader: Schema.Boolean
})

// --- moving the chat ---------------------------------------------------------------------------

/**
 * Shows another session in the chat frame. A loaded chat moves inside OpenCode's router (a
 * replaced history entry and the `popstate` its router listens for), in tens of milliseconds
 * instead of a whole app start. Otherwise the frame loads the URL, replacing its entry too, so
 * Back never steps through the chat.
 */
export const showInChat = (frame: HTMLIFrameElement, url: string): 'routed' | 'loading' => {
  const frameWindow = frame.contentWindow
  const frameDocument = frame.contentDocument

  if (
    frameWindow !== null &&
    frameDocument !== null &&
    frameDocument.readyState === 'complete' &&
    isChatRoute(frameDocument.URL, url)
  ) {
    const state: unknown = frameWindow.history.state

    frameWindow.history.replaceState(state, '', url)
    frameWindow.dispatchEvent(new PopStateEvent('popstate', { state }))

    return 'routed'
  }

  const settled =
    frameDocument === null ||
    (frameDocument.readyState === 'complete' && frameDocument.URL !== 'about:blank')

  if (frameWindow !== null && settled) frameWindow.location.replace(url)
  else frame.src = url

  return 'loading'
}

// --- done sessions' tabs -----------------------------------------------------------------------

/** OpenCode's own window event for sessions whose tabs are gone (v2.0.22). */
const tabsRemovedEvent = 'opencode:session-tabs-removed'

/** Where OpenCode's web UI saves its tab strip. Vltra only reads it. */
const tabsKey = 'opencode.window.browser.dat:tabs'

/** OpenCode saves its tab strip 100 ms after a change; Vltra reads it back after this. */
const checkDelay = 500

/** Sends while tabs stay: a chat that just loaded may not listen yet. */
const attempts = 5

const SessionTab = Schema.Struct({
  type: Schema.Literal('session'),
  server: Schema.String,
  sessionId: Schema.String
})

const isSessionTab = Schema.is(SessionTab)

const decodeTabs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Unknown)))

const savedTabs = (server: string, sessionIDs: ReadonlySet<string>) => {
  const raw = localStorage.getItem(tabsKey)

  if (raw === null) return Option.some([])

  return Option.map(decodeTabs(raw), tabs =>
    tabs.flatMap(tab =>
      isSessionTab(tab) && tab.server === server && sessionIDs.has(tab.sessionId)
        ? [tab.sessionId]
        : []
    )
  )
}

const sendTabsRemoved = (
  frame: HTMLIFrameElement,
  server: string,
  sessionIDs: ReadonlyArray<string>
): boolean => {
  const frameWindow = frame.contentWindow
  const frameDocument = frame.contentDocument

  if (frameWindow === null || frameDocument === null) return false

  // Made in the frame's realm: OpenCode checks `instanceof CustomEvent` against its own window.
  const event = frameDocument.createEvent('CustomEvent')

  event.initCustomEvent(tabsRemovedEvent, false, false, {
    server,
    directory: '',
    sessionIDs: [...sessionIDs]
  })
  frameWindow.dispatchEvent(event)

  return true
}

/**
 * Closes the given sessions' tabs in the chat's OpenCode tab strip through OpenCode's own event,
 * reading the saved strip back to send again for tabs that stayed. Returns the cleanup.
 */
export const closeChatTabs = (
  frame: HTMLIFrameElement,
  server: string,
  sessionIDs: ReadonlyArray<string>
): (() => void) => {
  let timer: number | undefined

  const attempt = (pending: ReadonlyArray<string>, left: number) => {
    if (!sendTabsRemoved(frame, server, pending)) return

    timer = window.setTimeout(() => {
      Option.match(savedTabs(server, new Set(pending)), {
        onNone: () =>
          console.warn(`Vltra: OpenCode's saved tabs (${tabsKey}) are not what Vltra expects`),
        onSome: stayed => {
          if (stayed.length === 0) return

          if (left > 1) attempt(stayed, left - 1)
          else console.warn(`Vltra: OpenCode kept ${stayed.length} done sessions' tabs open`)
        }
      })
    }, checkDelay)
  }

  if (sessionIDs.length > 0) attempt(sessionIDs, attempts)

  return () => window.clearTimeout(timer)
}

// --- the mount -----------------------------------------------------------------------------------

/** What the chat frame reports. */
export type ChatEvent = Data.TaggedEnum<{
  RuneUnavailable: Record<never, never>
  Loaded: Record<never, never>
  /** OpenCode's full-page connection form appeared or went away, even without a navigation. */
  ConnectionFormChanged: { readonly visible: boolean }
  /** OpenCode moved the chat to a session Vltra lists: Vltra opens it too. */
  Followed: { readonly sessionID: string }
  /** OpenCode went home with no tab left: Vltra closes the panel. */
  WentHome: Record<never, never>
}>

export const ChatEvent = Data.taggedEnum<ChatEvent>()

/** How often the chat's URL is read (OpenCode's `pushState` fires no event). */
const followInterval = 250

const hasLoaded = (frame: HTMLIFrameElement) =>
  frame.contentDocument?.readyState === 'complete' && frame.contentDocument.URL !== 'about:blank'

/**
 * Runs the chat frame: loads `url` first, then moves the one frame when it changes (`showInChat`,
 * focusing the new session's composer), reports a load, follows OpenCode's own moves (`chatMove`)
 * to a `listed` session or home, and keeps `done` sessions out of OpenCode's tab strip (once loaded
 * and whenever the set changes).
 */
export const RunChatFrame = Mount.makeStream(
  'RunChatFrame',
  {
    args: {
      sessionID: Schema.String,
      url: Schema.String,
      listed: Schema.Array(Schema.String),
      done: Schema.Array(Schema.String),
      /** What the chat's keys are weighed against (`forwardChatKeys`). */
      keys: ChatKeysSchema
    }
  },
  (frame: HTMLIFrameElement, first, changes) =>
    Stream.callback<ChatEvent, never, OpenChat>(
      Effect.fnUntraced(function* (queue) {
        const openChat = yield* OpenChat
        let current = first
        // When the leader started waiting, as this page's clock reads it.
        let leaderSince = first.keys.leader ? Date.now() : 0
        let stopKeys: (() => void) | undefined
        let stopHold: (() => void) | undefined
        let shown = first.sessionID
        let loaded = false
        let stopFocus: (() => void) | undefined
        let stopTabs: (() => void) | undefined
        let doneSent = ''

        const server = new URL(first.url, window.location.href).origin

        const closeDone = () => {
          const done = current.done.join('\n')

          if (!loaded || done === doneSent) return

          doneSent = done
          stopTabs?.()
          stopTabs = done === '' ? undefined : closeChatTabs(frame, server, current.done)
        }

        const keyContext = () => ({
          ...current.keys,
          leader: current.keys.leader && Date.now() - leaderSince < leaderTimeout
        })

        const onLoad = () => {
          // Each document the frame loads needs its own listener.
          stopKeys?.()
          stopKeys = forwardChatKeys(frame, keyContext)

          if (!loaded) {
            loaded = true
            Queue.offerUnsafe(queue, ChatEvent.Loaded())
            stopFocus ??= autoFocusComposer(frame, false)
          }

          doneSent = ''
          closeDone()
        }

        let last = 'about:blank'
        let connecting = false

        const command: ChatSurface = key => {
          if (key === 'i') focusComposer(frame)
          else if (key === 'G') scrollChatToEnd(frame)
          else scrollChat(frame, key === 'd' ? 1 : -1)
        }

        yield* Effect.acquireRelease(Ref.set(openChat.surface, Option.some(command)), () =>
          Ref.set(openChat.surface, Option.none())
        )

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            stopHold = holdFocusFromKeyboard(frame)
            frame.addEventListener('load', onLoad)
            frame.src = first.url

            const timer = window.setInterval(() => {
              const doc = frame.contentDocument

              if (doc === null) return

              // v2.5.1 servers/connect/screen.tsx. The form can arrive well after load, or
              // replace a working chat in place. Check the cookie only on that transition.
              const visible = doc.getElementById('server-connect-title') !== null

              if (visible !== connecting) {
                connecting = visible
                Queue.offerUnsafe(queue, ChatEvent.ConnectionFormChanged({ visible }))
              }

              const href = doc.URL

              if (href === last) return

              const from = last

              last = href

              ChatMove.$match(
                chatMove(from, href, shown, id => current.listed.includes(id)),
                {
                  Follow: ({ sessionID }) => {
                    shown = sessionID
                    Queue.offerUnsafe(queue, ChatEvent.Followed({ sessionID }))
                  },
                  Close: () => {
                    Queue.offerUnsafe(queue, ChatEvent.WentHome())
                  },
                  Stay: () => undefined
                }
              )
            }, followInterval)

            if (hasLoaded(frame)) onLoad()

            return timer
          }),
          timer =>
            Effect.sync(() => {
              frame.removeEventListener('load', onLoad)
              window.clearInterval(timer)
              stopFocus?.()
              stopTabs?.()
              stopKeys?.()
              stopHold?.()
            })
        )

        yield* Stream.runForEach(changes, args =>
          Effect.sync(() => {
            if (args.keys.leader && !current.keys.leader) leaderSince = Date.now()

            current = args

            if (args.sessionID !== shown) {
              shown = args.sessionID
              stopHold?.()
              stopHold = holdFocusFromKeyboard(frame)

              if (showInChat(frame, args.url) === 'routed') {
                stopFocus?.()
                stopFocus = autoFocusComposer(frame, true)
              }
            }

            closeDone()
          })
        ).pipe(Effect.forkScoped)
      })
    )
)
