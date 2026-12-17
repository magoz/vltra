import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { autoFocusComposer, focusComposer } from './ChatComposer.ts'
import { holdFocusFromKeyboard, isHoldingFocus, releaseFocus, trackInput } from './KeyboardFocus.ts'

// The chat's composer and the keyboard's focus hold in jsdom (the Next app's
// `chat-composer.test.ts`): a real same-origin frame.

/** A same-origin chat frame; `composer` adds OpenCode's prompt editor (as it does once loaded). */
const chatFrame = () => {
  const frame = document.createElement('iframe')

  document.body.append(frame)

  const frameDocument = frame.contentDocument

  if (frameDocument === null) throw new Error('no frame document')

  const composer = () => {
    const editor = frameDocument.createElement('div')

    editor.setAttribute('data-component', 'composer-editor')
    editor.setAttribute('contenteditable', 'true')
    editor.textContent = 'draft'
    frameDocument.body.append(editor)

    return editor
  }

  return { frame, frameDocument, composer }
}

const pointer = (fine: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: fine && query === '(pointer: fine)' }))

beforeEach(() => pointer(true))

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('chat composer', () => {
  it('focuses the composer once it shows, caret at the end', async () => {
    // The project filter leaves its popup mounted even when closed.
    const popup = document.createElement('div')

    popup.setAttribute('role', 'dialog')
    popup.setAttribute('data-closed', '')
    document.body.append(popup)

    const { frame, frameDocument, composer } = chatFrame()
    const stop = autoFocusComposer(frame, false)
    const editor = composer()

    await vi.waitFor(() => expect(frameDocument.activeElement).toBe(editor))
    expect(frame.contentWindow?.getSelection()?.focusOffset).toBe(1)
    stop()
  })

  it('leaves the keyboard alone on a phone, or while Vltra has a field focused', async () => {
    const phone = chatFrame()

    pointer(false)
    phone.composer()
    autoFocusComposer(phone.frame, false)

    expect(phone.frameDocument.activeElement).toBe(phone.frameDocument.body)

    pointer(true)

    const field = document.createElement('input')

    document.body.append(field)
    field.focus()

    const busy = chatFrame()

    busy.composer()
    autoFocusComposer(busy.frame, false)

    expect(document.activeElement).toBe(field)
  })

  it('focusComposer is false without a composer (a subagent session, still loading)', () => {
    const { frame, composer } = chatFrame()

    expect(focusComposer(frame)).toBe(false)

    composer()

    expect(focusComposer(frame)).toBe(true)
  })

  it('a session opened from the keyboard keeps the focus in Vltra until a click or `i`', async () => {
    trackInput()

    const { frame, frameDocument, composer } = chatFrame()
    const row = document.createElement('button')

    document.body.append(row)
    row.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))

    const stop = holdFocusFromKeyboard(frame)

    expect(isHoldingFocus()).toBe(true)

    // Vltra's own auto-focus asks first, and leaves the keyboard alone.
    const editor = composer()

    autoFocusComposer(frame, false)
    expect(document.activeElement).toBe(row)

    // OpenCode pulls the focus into the frame (its composer on a session change): it comes back.
    frame.focus()
    expect(document.activeElement).toBe(row)

    // `i` (focusComposer) ends the hold and gives the chat the caret.
    expect(focusComposer(frame)).toBe(true)
    expect(isHoldingFocus()).toBe(false)
    await vi.waitFor(() => expect(frameDocument.activeElement).toBe(editor))
    stop()
  })

  it('a session opened with a click (or a ⌘ chord) gets the caret', () => {
    trackInput()

    const { frame } = chatFrame()
    const at = (ms: number) => vi.setSystemTime(new Date(Date.UTC(2026, 11, 7, 12, 0, 0, ms)))

    vi.useFakeTimers()
    at(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))
    at(10)
    window.dispatchEvent(new Event('pointerdown'))
    holdFocusFromKeyboard(frame)
    expect(isHoldingFocus()).toBe(false)

    at(20)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', ctrlKey: true }))
    holdFocusFromKeyboard(frame)
    expect(isHoldingFocus()).toBe(false)

    // A plain key 2 s before: too long ago to count.
    at(30)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))
    at(2030)
    holdFocusFromKeyboard(frame)
    expect(isHoldingFocus()).toBe(false)
    releaseFocus()
    vi.useRealTimers()
  })
})
