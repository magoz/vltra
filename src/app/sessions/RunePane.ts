import { leaderWaits } from '#domain/Keymap'
import { Effect, Option, Predicate, Queue, Ref, Schema, Stream } from 'effect'
import { Mount } from 'effect/ui'
import { Vltra } from '../vltra/services/Vltra.ts'
import { ChatEvent, ChatKeysSchema, OpenChat } from './ChatFrame.ts'
import type { ChatKey } from './ChatFrame.ts'
import { forwardChatKeys } from './ChatKeys.ts'
import {
  holdFocusFromKeyboard,
  mayAutoFocus,
  releaseFocus,
  restoreDialogFocus
} from './KeyboardFocus.ts'

const selection = {
  sessionID: Schema.String,
  listed: Schema.Array(Schema.String),
  descendants: Schema.Array(Schema.String),
  keys: ChatKeysSchema
}

type Selection = Schema.Struct.Type<typeof selection>

// OpenCode Web's boot.js probe: reference types, SIMD and extended constants. The pane also
// compiles the response stream directly. Standard async WASM no longer requires JSPI.
export const supportsRune = () =>
  'WebAssembly' in window &&
  'compileStreaming' in WebAssembly &&
  'validate' in WebAssembly &&
  WebAssembly.validate(
    new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 1, 111, 0, 3, 2, 1, 0, 6, 9, 1, 127, 0, 65, 1, 65,
      2, 106, 11, 10, 23, 1, 21, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 26, 11
    ])
  )

// Let the session list arrive first. Compile once alongside pairing and the frame's JS;
// only pane.html instantiates the module. A failed warm-up falls back to normal boot.
export const warmRune = Stream.fromEffect(
  Effect.sync(() => {
    if (typeof window === 'undefined' || 'vltraRune' in window) return

    if (!supportsRune()) return

    const url = document.querySelector<HTMLMetaElement>('meta[name="vltra-rune"]')?.content
    const connection = 'connection' in navigator ? navigator.connection : undefined

    if (!url || (Predicate.hasProperty(connection, 'saveData') && connection.saveData === true))
      return

    const compiled = WebAssembly.compileStreaming(fetch(url, { priority: 'low' })).catch(
      () => undefined
    )

    Object.assign(window, { vltraRune: { url, module: compiled } })
  })
).pipe(Stream.drain)

/** One browser realm for the official app, including its global listeners, storage and canvas.
 * Wait for the requested transcript to paint before revealing it under Vltra's new title. */
export const mountRune = (
  frame: HTMLIFrameElement,
  first: Selection,
  emit: (event: ChatEvent) => void
) => {
  let current = first
  // An internal root change precedes the shell returning that root's child list.
  let awaitingChildren = false
  let stopHold = holdFocusFromKeyboard(frame)
  let stopKeys: (() => void) | undefined
  let stopFocus: (() => void) | undefined
  let timer: number | undefined
  let pendingFocus: 'i' | 'terminal' | undefined
  let state: 'starting' | 'switching' | 'shown' = 'starting'
  const controller = new AbortController()
  const { signal } = controller
  const failed = () => emit(ChatEvent.RuneUnavailable())
  const signedOut = () => emit(ChatEvent.SignedOut())

  const command = (detail: string) => {
    frame.contentWindow?.dispatchEvent(new CustomEvent('rune-command', { detail }))
  }

  const wait = () => {
    frame.style.opacity = '0'
    frame.inert = true
    window.clearTimeout(timer)

    if (!document.hidden) timer = window.setTimeout(failed, 45_000)
  }

  const open = () => {
    state = 'switching'
    command(current.sessionID)
  }

  // Don't leave Vltra's controls over Home, Settings, a draft or an unlisted session.
  const restoreSelection = () => {
    if (state !== 'shown') return
    wait()
    open()
  }

  const focus = (key: 'i' | 'terminal') => {
    const doc = frame.contentDocument

    // Rune enables its IME textarea once the canvas has taken focus.
    const target =
      (key === 'i' ? doc?.querySelector<HTMLElement>('textarea:not([inert])') : undefined) ??
      doc?.querySelector<HTMLCanvasElement>('canvas[data-rune-canvas]')

    target?.focus({ preventScroll: true })
    command(key)
  }

  const drawn = () => {
    const data = frame.contentDocument?.documentElement.dataset
    const id = data?.['route']

    if (state === 'starting') return

    if (!id) return restoreSelection()

    if (state === 'shown') {
      // A subagent belongs to this root's toolbar. A different root owns its own actions
      // as soon as Rune routes there, even if its transcript stalls or fails.
      if (id === current.sessionID || current.descendants.includes(id)) return

      if (!current.listed.includes(id)) {
        if (!awaitingChildren) restoreSelection()

        return
      }

      awaitingChildren = true
      current = { ...current, sessionID: id, descendants: [] }
      emit(ChatEvent.Followed({ sessionID: id }))

      return
    }

    // A host command supersedes any intermediate route, including a late previous paint.
    if (id !== current.sessionID || data?.['session'] !== id) return
    state = 'shown'
    window.clearTimeout(timer)
    frame.inert = false
    frame.style.opacity = ''

    if (mayAutoFocus(pendingFocus !== undefined)) focus(pendingFocus ?? 'i')
    else if (pendingFocus === 'terminal') command('terminal')
    pendingFocus = undefined
    emit(ChatEvent.Loaded())
  }

  frame.addEventListener(
    'load',
    () => {
      stopKeys?.()
      stopFocus?.()

      if (!frame.contentDocument) return failed()

      stopFocus = restoreDialogFocus(frame)
      stopKeys = forwardChatKeys(frame, () => ({
        ...current.keys,
        descendants: current.descendants,
        leader: leaderWaits(current.keys.leaderAt, performance.now())
      }))
    },
    { signal }
  )
  frame.addEventListener('rune-ready', open, { signal })
  frame.addEventListener('rune-frame', drawn, { signal })
  frame.addEventListener(
    'rune-new',
    () => {
      if (state === 'shown') emit(ChatEvent.RequestedNewSession())
    },
    { signal }
  )
  frame.addEventListener('rune-failed', failed, { signal })
  frame.addEventListener('rune-signed-out', signedOut, { signal })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (state !== 'shown') wait()
    },
    { signal }
  )
  wait()

  return {
    key(key: ChatKey) {
      // A quick `j i` or terminal click can arrive before the new session paints.
      if (key === 'i' || key === 'terminal') {
        releaseFocus()

        if (state === 'shown') return focus(key)
        pendingFocus = key

        return
      }

      if (state === 'shown') command(key)
    },
    select(next: Selection) {
      const changed = current.sessionID !== next.sessionID
      current = next

      if (awaitingChildren) {
        awaitingChildren = false

        if (!changed) return drawn()
      }

      if (!changed) return
      pendingFocus = undefined
      stopHold()
      stopHold = holdFocusFromKeyboard(frame)
      wait()

      if (state !== 'starting') open()
    },
    dispose() {
      controller.abort()
      window.clearTimeout(timer)
      frame.inert = false
      frame.style.opacity = ''
      stopKeys?.()
      stopFocus?.()
      stopHold()
    }
  }
}

export const RunRunePane = Mount.makeStream(
  'RunRunePane',
  { args: selection },
  (frame: HTMLIFrameElement, first, changes) =>
    Stream.callback<ChatEvent, never, OpenChat | Vltra>(
      Effect.fnUntraced(function* (queue) {
        const chat = yield* OpenChat
        const vltra = yield* Vltra
        const emit = (event: ChatEvent) => Queue.offerUnsafe(queue, event)

        const view = yield* Effect.acquireRelease(
          Effect.sync(() => mountRune(frame, first, emit)),
          pane => Effect.sync(() => pane.dispose())
        )

        yield* Effect.acquireRelease(Ref.set(chat.surface, Option.some(view.key)), () =>
          Ref.set(chat.surface, Option.none())
        )
        yield* Stream.runForEach(changes, next => Effect.sync(() => view.select(next))).pipe(
          Effect.forkScoped
        )

        if (!supportsRune()) {
          emit(ChatEvent.UnsupportedBrowser())

          return
        }

        const status = yield* vltra.chatStatus

        if (status === 'paired') frame.src = '/rune/pane.html'
        else if (status === 'signedOut') emit(ChatEvent.PairingRequired())
        else emit(ChatEvent.RuneUnavailable())
      })
    )
)
