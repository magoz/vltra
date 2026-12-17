import { leaderWaits } from '#domain/Keymap'
import { Effect, Option, Predicate, Queue, Ref, Schema, Stream } from 'effect'
import { Mount } from 'effect/ui'
import { ChatEvent, ChatKeysSchema, OpenChat } from './ChatFrame.ts'
import type { ChatKey } from './ChatFrame.ts'
import { forwardChatKeys } from './ChatKeys.ts'
import { holdFocusFromKeyboard, mayAutoFocus, releaseFocus } from './KeyboardFocus.ts'

const selection = {
  sessionID: Schema.String,
  listed: Schema.Array(Schema.String),
  keys: ChatKeysSchema
}

type Selection = Schema.Struct.Type<typeof selection>

// Let the session list arrive first. Compile once alongside pairing and the frame's JS;
// only pane.html instantiates the module. A failed warm-up falls back to normal boot.
export const warmRune = Stream.fromEffect(
  Effect.sync(() => {
    if (typeof window === 'undefined' || 'vltraRune' in window) return

    if (!('WebAssembly' in window) || !('promising' in WebAssembly)) return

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
const mount = (frame: HTMLIFrameElement, first: Selection, emit: (event: ChatEvent) => void) => {
  let current = first
  let stopHold = holdFocusFromKeyboard(frame)
  let stopKeys: (() => void) | undefined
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

  const painted = () => {
    const id = frame.contentDocument?.documentElement.dataset['session']

    if (!id || state === 'starting') return

    if (state === 'switching') {
      if (id !== current.sessionID) return
      state = 'shown'
      window.clearTimeout(timer)
      frame.inert = false
      frame.style.opacity = ''

      if (mayAutoFocus(pendingFocus !== undefined)) focus(pendingFocus ?? 'i')
      pendingFocus = undefined
      emit(ChatEvent.Loaded())
    } else if (id !== current.sessionID) {
      if (!current.listed.includes(id)) return restoreSelection()
      current = { ...current, sessionID: id }
      emit(ChatEvent.Followed({ sessionID: id }))
    }
  }

  const start = async () => {
    if (!('WebAssembly' in window) || !('promising' in WebAssembly)) {
      return emit(ChatEvent.UnsupportedBrowser())
    }

    const status = await fetch('/api/vltra/chat/pair', { cache: 'no-store', signal })

    if (signal.aborted) return

    if (status.status === 401) return signedOut()

    if (!status.ok) return failed()
    frame.src = '/rune/pane.html'
  }

  frame.addEventListener(
    'load',
    () => {
      stopKeys?.()
      stopKeys = forwardChatKeys(frame, () => ({
        ...current.keys,
        leader: leaderWaits(current.keys.leaderAt, performance.now())
      }))
    },
    { signal }
  )
  frame.addEventListener('rune-ready', open, { signal })
  frame.addEventListener('rune-painted', painted, { signal })
  frame.addEventListener('rune-outside', restoreSelection, { signal })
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
  void start().catch(() => {
    if (!signal.aborted) failed()
  })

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
      stopHold()
    }
  }
}

export const RunRunePane = Mount.makeStream(
  'RunRunePane',
  { args: selection },
  (frame: HTMLIFrameElement, first, changes) =>
    Stream.callback<ChatEvent, never, OpenChat>(
      Effect.fnUntraced(function* (queue) {
        const chat = yield* OpenChat

        const view = yield* Effect.acquireRelease(
          Effect.sync(() => mount(frame, first, event => Queue.offerUnsafe(queue, event))),
          pane => Effect.sync(() => pane.dispose())
        )

        yield* Effect.acquireRelease(Ref.set(chat.surface, Option.some(view.key)), () =>
          Ref.set(chat.surface, Option.none())
        )
        yield* Stream.runForEach(changes, next => Effect.sync(() => view.select(next))).pipe(
          Effect.forkScoped
        )
      })
    )
)
