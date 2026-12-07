import { ChatMove, chatMove, isChatRoute } from '#domain/ChatRoute'
import { Data, Effect, Option, Queue, Schema, Stream } from 'effect'
import { Mount } from 'effect/ui'

// The session panel's OpenCode chat, a same-origin iframe (DESIGN.md "Session panel"): what the
// Next app's `session-panel.tsx` hooks do to it (`chat-navigation.ts`' `showInChat`,
// `useFollowChat`, `chat-tabs.ts`' `useCloseDoneTabs`, `chat-composer.ts`' focus on load), as one
// mount. The chat's keys and the keyboard's focus hold come with the leader (phase 2c).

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

// --- the composer --------------------------------------------------------------------------------

/** OpenCode's prompt editor (v2.0.20 `composer/editor/editor.tsx`), a contenteditable. */
const composerSelector = '[data-component="composer-editor"][contenteditable="true"]'

/** How long a new chat may take to show its composer before the auto-focus gives up. */
const composerWait = 15_000

const composerOf = (frame: HTMLIFrameElement): HTMLElement | undefined =>
  frame.contentDocument?.querySelector<HTMLElement>(composerSelector) ?? undefined

/** Puts the caret at the end of the chat's composer, as OpenCode's own type-to-focus does. */
export const focusComposer = (frame: HTMLIFrameElement): boolean => {
  const composer = composerOf(frame)
  const frameWindow = frame.contentWindow

  if (composer === undefined || frameWindow === null) return false

  frameWindow.focus()
  composer.focus()

  const selection = frameWindow.getSelection()

  if (selection !== null) {
    selection.selectAllChildren(composer)
    selection.collapseToEnd()
  }

  return true
}

/**
 * Whether opening a chat may take the keyboard: a desktop (a fine pointer; on a phone it would
 * pop the keyboard up) where Vltra itself is not busy with it (a field, a dialog).
 */
const mayAutoFocus = () => {
  if (!window.matchMedia('(pointer: fine)').matches) return false

  const active = document.activeElement

  return (
    active?.closest('input, textarea, select, [contenteditable="true"]') == null &&
    document.querySelector('[role="dialog"], [role="alertdialog"]') === null
  )
}

/**
 * Focuses the composer of a chat that just loaded once it shows (OpenCode renders it after its own
 * data loads). After a move to another session, `replacing`: the composer on screen is the last
 * session's, so it waits for the new one. Gives up after `composerWait`. Returns the cleanup.
 */
const autoFocusComposer = (frame: HTMLIFrameElement, replacing: boolean): (() => void) => {
  const frameDocument = frame.contentDocument

  if (frameDocument === null) return () => undefined

  const stale = replacing ? composerOf(frame) : undefined

  const settle = () => {
    const composer = composerOf(frame)

    if (composer === undefined || composer === stale) return false

    if (mayAutoFocus()) focusComposer(frame)

    return true
  }

  if (settle()) return () => undefined

  const observer = new MutationObserver(() => {
    if (settle()) stop()
  })

  const timeout = window.setTimeout(() => stop(), composerWait)

  const stop = () => {
    observer.disconnect()
    window.clearTimeout(timeout)
  }

  observer.observe(frameDocument, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['contenteditable']
  })

  return stop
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
const closeChatTabs = (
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
  Loaded: Record<never, never>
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
      done: Schema.Array(Schema.String)
    }
  },
  (frame: HTMLIFrameElement, first, changes) =>
    Stream.callback<ChatEvent>(
      Effect.fnUntraced(function* (queue) {
        let current = first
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

        const onLoad = () => {
          if (!loaded) {
            loaded = true
            Queue.offerUnsafe(queue, ChatEvent.Loaded())
            stopFocus ??= autoFocusComposer(frame, false)
          }

          doneSent = ''
          closeDone()
        }

        let last = 'about:blank'

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            frame.addEventListener('load', onLoad)
            frame.src = first.url

            const timer = window.setInterval(() => {
              const href = frame.contentDocument?.URL

              if (href === undefined || href === last) return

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
            })
        )

        yield* Stream.runForEach(changes, args =>
          Effect.sync(() => {
            current = args

            if (args.sessionID !== shown) {
              shown = args.sessionID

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
