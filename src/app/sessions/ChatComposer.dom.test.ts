import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  holdFocusFromKeyboard,
  isHoldingFocus,
  mayAutoFocus,
  releaseFocus,
  trackInput
} from './KeyboardFocus.ts'

// The chat's composer and the keyboard's focus hold in jsdom (the Next app's
// `chat-composer.test.ts`): a real same-origin frame.

/** A same-origin Rune frame. */
const chatFrame = () => {
  const frame = document.createElement('iframe')

  document.body.append(frame)

  return frame
}

const pointer = (fine: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: fine && query === '(pointer: fine)' }))

beforeEach(() => pointer(true))

afterEach(() => {
  releaseFocus()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('chat composer', () => {
  it('allows autofocus only after a dialog closes', () => {
    // The project filter leaves its popup mounted even when closed.
    const popup = document.createElement('div')

    popup.setAttribute('role', 'dialog')
    document.body.append(popup)
    expect(mayAutoFocus()).toBe(false)
    popup.setAttribute('data-closed', '')
    expect(mayAutoFocus()).toBe(true)
  })

  it('leaves the keyboard alone on a phone, or while Vltra has a field focused', () => {
    pointer(false)
    expect(mayAutoFocus()).toBe(false)
    expect(mayAutoFocus(true)).toBe(true)

    pointer(true)

    const field = document.createElement('input')

    document.body.append(field)
    field.focus()

    expect(mayAutoFocus()).toBe(false)
  })

  it('a session opened from the keyboard keeps the focus in Vltra until a click or `i`', () => {
    vi.useFakeTimers()
    trackInput()

    const frame = chatFrame()
    const row = document.createElement('button')

    document.body.append(row)
    row.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))

    const stop = holdFocusFromKeyboard(frame)

    expect(isHoldingFocus()).toBe(true)

    // A cold WASM load can take longer than the old composer's ten-second timeout.
    vi.advanceTimersByTime(15_000)
    expect(mayAutoFocus()).toBe(false)
    expect(document.activeElement).toBe(row)

    // OpenCode pulls the focus into the frame (its composer on a session change): it comes back.
    frame.focus()
    expect(document.activeElement).toBe(row)

    releaseFocus()
    expect(mayAutoFocus()).toBe(true)
    stop()
  })

  it('a session opened with a click (or a ⌘ chord) gets the caret', () => {
    trackInput()

    const frame = chatFrame()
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
