import { Effect, Option, Queue, Ref, Schema, Stream } from 'effect'
import { Mount } from 'effect/ui'
import { OpenChat } from './ChatFrame.ts'
import { openedWithKeys } from './KeyboardFocus.ts'

// The wasm-bindgen module is built separately and loaded only when the first session opens.
// Keep the generated JS, nested snippets and wasm together under public/rune/.
type Notify = (session: string, action: string, request: string, body: string) => void

type Pane = {
  readonly default: () => Promise<void>
  readonly start: (notify: Notify) => Promise<void>
  readonly close: () => void
  readonly show: (
    id: string,
    messages: string,
    running: boolean,
    draft: string,
    permissions: string,
    forms: string
  ) => void
  readonly event: (raw: string) => void
  readonly command: (key: string) => void
  readonly sent: (session: string, text: string) => void
}

const modulePath = '/rune/vltra.js'

let loaded: Promise<Pane> | undefined

const load = async () => {
  const pane: Pane = await import(/* @vite-ignore */ modulePath)
  await pane.default()

  return pane
}

const selection = {
  sessionID: Schema.String,
  running: Schema.Boolean,
  idle: Schema.UndefinedOr(Schema.Number),
  permissions: Schema.Array(Schema.String),
  forms: Schema.Array(Schema.String)
}

type Selection = Schema.Struct<typeof selection>['Type']

type Notice = 'ready' | 'signedOut' | 'fallback' | 'writeFailed' | 'accepted'

const decodeEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.String,
      data: Schema.Struct({ sessionID: Schema.optional(Schema.String) })
    })
  )
)

const drafts = new Map<string, string>()

const writing = new Set<string>()

const endpoint = (id: string) => `/api/session/${encodeURIComponent(id)}`

/** Only explicit composer/dock actions cross the write boundary. Never retry a write. */
const write = (current: Selection, action: string, request: string, body: string) => {
  const base = endpoint(current.sessionID)

  const post = (path: string, json: string) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json
    })

  const id = encodeURIComponent(request)

  switch (action) {
    case 'prompt':
      if (current.permissions.length || current.forms.length) return undefined

      return post('/prompt', JSON.stringify({ text: body }))
    case 'stop':
      return fetch(`${base}/interrupt?resume=true`, { method: 'POST' })
    case 'permission':
      if (current.permissions.includes(request) && (body === 'once' || body === 'reject'))
        return post(`/permission/${id}/reply`, JSON.stringify({ decision: body }))
      break
    case 'form':
      if (current.forms.includes(request)) return post(`/form/${id}/reply`, body)
      break
    case 'dismiss':
      if (current.forms.includes(request)) return fetch(`${base}/form/${id}`, { method: 'DELETE' })
  }

  return undefined
}

const empty = '{"data":[]}'

const mount = (canvas: HTMLCanvasElement, first: Selection, emit: (notice: Notice) => void) => {
  let pane: Pane | undefined
  let current = first
  let disposed = false
  let ready = false
  let focus = !openedWithKeys()
  let reading: AbortController | undefined
  let events: EventSource | undefined
  let timer: number | undefined
  let firstFrame: number | undefined

  const key = (command: string) => {
    if (!ready) return

    if (command === 'i') canvas.focus({ preventScroll: true })
    pane?.command(command)
  }

  const schedule = (ms: number) => {
    window.clearTimeout(timer)

    if (!disposed) timer = window.setTimeout(refresh, ms)
  }

  const expectFrame = () => {
    window.clearTimeout(firstFrame)
    firstFrame = window.setTimeout(() => {
      if (!ready && !document.hidden) emit('fallback')
    }, 30_000)
  }

  // Cancel the previous page on selection/reconnect. Rune applies live deltas directly; refresh
  // from the server at run boundaries and periodically while busy to close any stream gaps.
  async function refresh() {
    if (disposed || !pane || document.hidden) return
    window.clearTimeout(timer)
    reading?.abort()
    const controller = new AbortController()
    reading = controller
    const { signal } = controller
    const { sessionID, running, permissions, forms } = current

    const get = async (path: string) => {
      const response = await fetch(endpoint(sessionID) + path, { signal, cache: 'no-store' })

      if (!response.ok) throw response

      return response.text()
    }

    try {
      const [page, asks, questions] = await Promise.all([
        get('/message?order=desc&limit=80'),
        permissions.length ? get('/permission') : empty,
        forms.length ? get('/form') : empty
      ])

      if (signal.aborted) return
      pane.show(sessionID, page, running, drafts.get(sessionID) ?? '', asks, questions)

      if (running) schedule(30_000)
    } catch (error) {
      if (signal.aborted) return

      if (error instanceof Response && error.status === 401) emit('signedOut')
      else emit('fallback')
    } finally {
      if (reading === controller) reading = undefined
    }
  }

  const notify: Notify = (id, action, request, body) => {
    if (disposed || id !== current.sessionID) return

    if (action === 'ready') {
      if (ready) return
      window.clearTimeout(firstFrame)
      ready = true
      canvas.style.visibility = 'visible'
      emit('ready')

      if (
        focus &&
        window.matchMedia('(pointer: fine)').matches &&
        !document.querySelector('[role="dialog"]') &&
        !document.activeElement?.matches('input,textarea,[contenteditable=true]')
      )
        queueMicrotask(() => {
          if (!disposed && id === current.sessionID) key('i')
        })

      return
    }

    if (!ready) return

    if (action === 'draft') {
      if (body === '') drafts.delete(id)
      else drafts.set(id, body)

      return
    }

    if (writing.has(id)) return
    const sent = write(current, action, request, body)

    if (sent === undefined) return
    writing.add(id)
    void sent
      .then(response => {
        if (!response.ok) throw response

        if (action === 'prompt') {
          if (drafts.get(id) === body) drafts.delete(id)

          if (!disposed) pane?.sent(id, body)
        }

        if (!disposed && id === current.sessionID) {
          emit('accepted')
          schedule(100)
        }
      })
      .catch(() => {
        if (!disposed && id === current.sessionID) emit('writeFailed')
      })
      .finally(() => writing.delete(id))
  }

  const visible = () => {
    if (document.hidden) return

    if (!ready) expectFrame()
    void refresh()
  }

  const panic = () => emit('fallback')

  const start = async () => {
    if (!('promising' in WebAssembly)) return emit('fallback')
    const status = await fetch('/api/vltra/chat/pair', { cache: 'no-store' })

    if (disposed) return

    if (status.status === 401) return emit('signedOut')

    if (!status.ok) return emit('fallback')
    loaded ??= load()
    const binding = await loaded

    if (disposed) return
    pane = binding
    window.addEventListener('runepanic', panic)
    await pane.start(notify)

    if (disposed) return
    document.addEventListener('visibilitychange', visible)
    events = new EventSource('/api/event')
    // The first page follows the SSE handshake. A reconnect always picks up a fresh page.
    events.onopen = () => void refresh()
    events.onerror = () => {
      if (events?.readyState === EventSource.CLOSED) emit('fallback')
    }

    events.onmessage = event => {
      const decoded = decodeEvent(event.data)

      if (
        Option.isNone(decoded) ||
        decoded.value.data.sessionID !== current.sessionID ||
        !ready ||
        document.hidden
      )
        return

      if (decoded.value.type.startsWith('session.execution.')) schedule(150)
      else if (!reading) pane?.event(event.data)
    }
  }

  canvas.style.visibility = 'hidden'
  expectFrame()
  void start().catch(() => {
    if (!disposed) emit('fallback')
  })

  return {
    key,
    select(next: Selection) {
      reading?.abort()

      if (next.sessionID !== current.sessionID) {
        canvas.style.visibility = 'hidden'
        ready = false
        focus = !openedWithKeys()
        expectFrame()
      }

      current = next
      void refresh()
    },
    dispose() {
      disposed = true
      window.clearTimeout(timer)
      window.clearTimeout(firstFrame)
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('runepanic', panic)
      reading?.abort()
      events?.close()
      pane?.close()
    }
  }
}

export const RunRunePane = Mount.makeStream(
  'RunRunePane',
  { args: selection },
  (canvas: HTMLCanvasElement, first, changes) =>
    Stream.callback<Notice, never, OpenChat>(
      Effect.fnUntraced(function* (queue) {
        const chat = yield* OpenChat

        const view = yield* Effect.acquireRelease(
          Effect.sync(() => mount(canvas, first, notice => Queue.offerUnsafe(queue, notice))),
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
