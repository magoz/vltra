import { defaultKeymap } from '#domain/Keymap'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ChatEvent } from './ChatFrame.ts'
import { isHoldingFocus, trackInput } from './KeyboardFocus.ts'
import { mountRune, supportsRune } from './RunePane.ts'

const selection = (sessionID: string) => ({
  sessionID,
  listed: ['ses_a', 'ses_b'],
  descendants: sessionID === 'ses_a' ? ['ses_child'] : [],
  keys: { keymap: defaultKeymap, installed: false, mac: false, leaderAt: null }
})

const pane = () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const root = frame.contentDocument?.documentElement

  if (!root || !frame.contentWindow) throw new Error('Missing frame')

  const events: ChatEvent[] = []
  const commands: unknown[] = []
  frame.contentWindow.addEventListener('rune-command', event => {
    if (event instanceof CustomEvent) commands.push(event.detail)
  })
  const view = mountRune(frame, selection('ses_a'), event => events.push(event))
  onTestFinished(view.dispose)
  const notify = (name: string) => frame.dispatchEvent(new Event(name))

  const draw = (route: string, painted = true) => {
    root.dataset['route'] = route

    if (painted) root.dataset['session'] = route
    else delete root.dataset['session']
    notify('rune-frame')
  }

  return { frame, commands, events, notify, draw, view }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('Rune browser support', () => {
  it('accepts standard asynchronous WebAssembly without JSPI', () => {
    const { validate, compileStreaming } = WebAssembly
    vi.stubGlobal('WebAssembly', { validate, compileStreaming })
    expect(supportsRune()).toBe(true)
  })

  it('rejects a browser missing the required WASM features', () => {
    vi.stubGlobal('WebAssembly', {
      compileStreaming: WebAssembly.compileStreaming,
      validate: () => false
    })
    expect(supportsRune()).toBe(false)
  })
})

describe('Rune navigation', () => {
  it('offers Retry when a browser error page replaces the frame on keyboard open', () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 1) })
    trackInput()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }))
    const { frame, notify, events, view } = pane()
    notify('load')
    expect(isHoldingFocus()).toBe(true)
    Object.defineProperty(frame, 'contentDocument', { value: null })
    notify('load')
    expect(events).toEqual([ChatEvent.RuneUnavailable()])
    view.dispose()
    expect(isHoldingFocus()).toBe(false)
  })

  it('returns dialog focus to the same Rune field and selection, never to a different session', () => {
    const { frame, notify, draw, view } = pane()
    const doc = frame.contentDocument

    if (!doc) throw new Error('Missing document')

    const editor = doc.createElement('textarea')
    doc.body.append(editor)
    notify('load')
    notify('rune-ready')
    draw('ses_a')
    editor.value = 'hello'
    editor.focus()
    editor.setSelectionRange(1, 3)

    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.tabIndex = -1
    document.body.append(dialog)
    editor.blur()
    dialog.focus()
    frame.focus()
    expect(doc.activeElement).toBe(editor)
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([1, 3])

    editor.blur()
    dialog.focus()
    view.select(selection('ses_b'))
    draw('ses_b')
    frame.focus()
    expect(doc.activeElement).toBe(doc.body)
  })

  it('waits for the latest selection and defers the caret through a slow boot', () => {
    const { frame, commands, events, notify, draw, view } = pane()
    view.select(selection('ses_b'))
    view.key('i')
    notify('rune-ready')
    draw('ses_a')
    draw('ses_b', false)
    notify('rune-new')
    expect(frame.inert).toBe(true)
    expect(events).toEqual([])
    expect(commands).toEqual(['ses_b'])
    draw('ses_b')
    expect(frame.inert).toBe(false)
    expect(commands).toEqual(['ses_b', 'i'])
    notify('rune-new')
    expect(events).toEqual([ChatEvent.Loaded(), ChatEvent.RequestedNewSession()])
  })

  it('keeps children under their root and follows another root even if it never paints', () => {
    const { commands, events, notify, draw, view } = pane()
    notify('rune-ready')
    draw('ses_a')
    draw('ses_child')
    expect(events).toEqual([ChatEvent.Loaded()])
    draw('ses_b', false)
    expect(events).toEqual([ChatEvent.Loaded(), ChatEvent.Followed({ sessionID: 'ses_b' })])
    view.select(selection('ses_b'))
    expect(commands).toEqual(['ses_a'])
  })

  it('keeps a child opened before the shell acknowledges its new root', () => {
    const { commands, notify, draw, view } = pane()
    notify('rune-ready')
    draw('ses_a')
    draw('ses_b')
    draw('ses_child_b')
    view.select({ ...selection('ses_b'), descendants: ['ses_child_b'] })
    expect(commands).toEqual(['ses_a'])
    draw('ses_unknown')
    expect(commands).toEqual(['ses_a', 'ses_b'])
  })

  it('hides unsupported routes and restores the selected session or offers Retry', () => {
    vi.useFakeTimers()
    const { frame, commands, events, notify, draw } = pane()
    notify('rune-ready')
    draw('ses_a')
    draw('ses_unknown', false)
    expect(frame.inert).toBe(true)
    draw('ses_a')
    expect(frame.inert).toBe(false)
    draw('', false)
    expect(commands).toEqual(['ses_a', 'ses_a', 'ses_a'])
    vi.advanceTimersByTime(45_000)
    expect(events.at(-1)).toEqual(ChatEvent.RuneUnavailable())
  })
})
