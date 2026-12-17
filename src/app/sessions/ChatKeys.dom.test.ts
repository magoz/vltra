import { defaultKeymap } from '#domain/Keymap'
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { forwardChatKeys } from './ChatKeys.ts'
import type { ChatKeyContext } from './ChatKeys.ts'

// The chat's keys in jsdom (the Next app's `chat-keys.test.ts`): a real same-origin frame, its
// document's listeners, Vltra's document's.

/** A test's mutable hold on the context the mount reads at each key. */
type Ref<A> = { current: A }

/** A same-origin chat frame, and the keys that reached Vltra's document and the chat's own. */
const setup = () => {
  const frame = document.createElement('iframe')

  document.body.append(frame)

  const frameDocument = frame.contentDocument

  if (frameDocument === null) throw new Error('no frame document')

  frameDocument.body.innerHTML =
    '<textarea></textarea><button>Send</button><div role="dialog"><button>Ok</button></div>'

  const vltra: Array<string> = []
  const chat: Array<string> = []

  // Vltra takes `j` and `⌘K` (as `useKeys` and the launcher do) and leaves the rest.
  const onVltraKey = (event: KeyboardEvent) => {
    vltra.push(event.key)

    if (event.key === 'j' || (event.key === 'k' && event.metaKey)) event.preventDefault()
  }

  document.addEventListener('keydown', onVltraKey)
  frameDocument.addEventListener('keydown', event => chat.push(event.key))

  // What the shell hands the mount: the keymap, a browser tab, the leader not waiting.
  const context: Ref<ChatKeyContext> = {
    current: {
      keymap: defaultKeymap,
      installed: false,
      mac: false,
      leader: false,
      descendants: ['ses_child']
    }
  }

  const detach = forwardChatKeys(frame, () => context.current)

  /** Presses `key` on `on` (focused first), else with nothing focused in the chat. */
  const press = (key: string, on?: HTMLElement, init: KeyboardEventInit = {}) => {
    on?.focus()

    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })

    ;(on ?? frameDocument).dispatchEvent(event)

    return event
  }

  const cleanup = () => {
    detach?.()
    document.removeEventListener('keydown', onVltraKey)
    frame.remove()
  }

  /** The leader was pressed: the next key is Vltra's. */
  const awaitNextKey = () => {
    context.current = { ...context.current, leader: true }
  }

  return { frame, frameDocument, vltra, chat, press, detach, cleanup, context, awaitNextKey }
}

describe('forwardChatKeys', () => {
  let chatFrame: ReturnType<typeof setup>

  beforeEach(() => {
    chatFrame = setup()
  })

  afterEach(() => {
    chatFrame.cleanup()
  })

  it('hands Vltra the keys it takes, which the chat then never sees', () => {
    const event = chatFrame.press('j')

    expect(chatFrame.vltra).toEqual(['j'])
    expect(chatFrame.chat).toEqual([])
    expect(event.defaultPrevented).toBe(true)
  })

  it('lets Rune close its own picker but never stops a run with Escape in its editor', () => {
    const { frameDocument, press, chat, vltra } = chatFrame
    const root = frameDocument.documentElement
    const editor = frameDocument.querySelector('textarea')

    if (!editor) throw new Error('missing fixture')

    frameDocument.querySelector('[role="dialog"]')?.remove()
    root.dataset['route'] = 'ses_a'
    root.toggleAttribute('data-covered', true)
    press('j')
    press('Escape', editor)
    root.toggleAttribute('data-covered', false)
    const escape = press('Escape', editor)
    root.dataset['session'] = 'ses_a'
    press('Escape', editor)

    expect(escape.defaultPrevented).toBe(true)
    expect(chat).toEqual(['j', 'Escape'])
    expect(vltra).toEqual([])
  })

  it('lets Rune take Escape back from a subagent to its parent', () => {
    const { frameDocument, press, chat } = chatFrame
    frameDocument.documentElement.dataset['route'] = 'ses_child'
    press('Escape')
    expect(chat).toEqual(['Escape'])
  })

  it('keeps choices and custom answers in Rune only while asking, with Escape and leader intact', () => {
    const { frameDocument, press, chat, vltra, awaitNextKey, context } = chatFrame
    const root = frameDocument.documentElement
    root.dataset['route'] = 'ses_a'
    root.toggleAttribute('data-question', true)
    press('2')
    press('j')
    press('Enter')
    expect(press('Escape').defaultPrevented).toBe(true)
    expect(vltra).toEqual([])
    press('k', undefined, { code: 'KeyK', metaKey: true })
    awaitNextKey()
    press('j')
    expect(chat).toEqual(['2', 'j', 'Enter'])
    expect(vltra).toEqual(['k', 'j'])

    context.current = { ...context.current, leader: false }
    root.toggleAttribute('data-question', false)
    expect(press('j').defaultPrevented).toBe(true)
  })

  it('keeps shell control keys in the terminal while Cmd+K still opens the launcher', () => {
    const { frameDocument, context, press, chat, vltra } = chatFrame
    context.current = { ...context.current, installed: true, mac: true }
    const input = frameDocument.querySelector('textarea')

    if (!input) throw new Error('missing fixture')

    frameDocument.documentElement.toggleAttribute('data-terminal', true)
    press('c', input, { code: 'KeyC', ctrlKey: true })
    press('k', input, { code: 'KeyK', metaKey: true })
    press('d', input, { code: 'KeyD', ctrlKey: true })
    press('k', input, { code: 'KeyK', ctrlKey: true })

    expect(chat).toEqual(['c', 'd', 'k'])
    expect(vltra).toEqual(['k'])
  })

  it("leaves the keys Vltra does not take to the chat (OpenCode's type-to-focus)", () => {
    const event = chatFrame.press('x')

    expect(chatFrame.vltra).toEqual(['x'])
    expect(chatFrame.chat).toEqual(['x'])
    expect(event.defaultPrevented).toBe(false)
  })

  it('keeps typing, overlays, scroll keys and Enter on a control in the chat', () => {
    const textarea = chatFrame.frameDocument.querySelector('textarea')
    const send = chatFrame.frameDocument.querySelector('button')
    const dialog = chatFrame.frameDocument.querySelector('[role="dialog"]')?.querySelector('button')

    if (!(textarea && send && dialog)) throw new Error('missing fixture')

    chatFrame.press('ArrowDown')
    chatFrame.press('j', textarea)
    chatFrame.press('j', dialog)
    chatFrame.press('Enter', send)

    expect(chatFrame.vltra).toEqual([])
    expect(chatFrame.chat).toEqual(['ArrowDown', 'j', 'j', 'Enter'])
  })

  it('gives the chat Escape first, and an unused one moves focus out of the frame to Vltra', () => {
    chatFrame.frame.focus()

    // OpenCode uses this one (closing a menu, say).
    const used = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })

    used.preventDefault()
    chatFrame.frameDocument.dispatchEvent(used)

    expect(document.activeElement).toBe(chatFrame.frame)

    chatFrame.press('Escape')

    expect(chatFrame.vltra).toEqual([])
    expect(chatFrame.chat).toEqual(['Escape', 'Escape'])
    expect(document.activeElement).not.toBe(chatFrame.frame)
  })

  it("keeps Escape from OpenCode's Stop: from the composer it leaves the chat instead", () => {
    const { frameDocument } = chatFrame

    frameDocument.querySelector('[role="dialog"]')?.remove()

    const composer = frameDocument.createElement('div')

    composer.dataset['component'] = 'composer-editor'
    composer.contentEditable = 'true'
    frameDocument.body.append(composer)

    const opencode: Array<string> = []

    // OpenCode's keybinds listen on its document in the capture phase (`command.tsx`).
    frameDocument.addEventListener('keydown', event => opencode.push(event.key), { capture: true })
    chatFrame.frame.focus()

    const event = chatFrame.press('Escape', composer)

    expect(event.defaultPrevented).toBe(true)
    expect(opencode).toEqual([])
    expect(document.activeElement).not.toBe(chatFrame.frame)

    // While composing (IME), and with an overlay of OpenCode's open, Escape is the chat's.
    chatFrame.press('Escape', composer, { isComposing: true })

    const menu = frameDocument.createElement('div')

    menu.setAttribute('role', 'listbox')
    frameDocument.body.append(menu)
    chatFrame.press('Escape', composer)

    // Another field of OpenCode's (a rename, a search) keeps it too.
    menu.remove()
    chatFrame.press('Escape', frameDocument.querySelector('textarea') ?? undefined)

    expect(opencode).toEqual(['Escape', 'Escape', 'Escape'])
  })

  it('after the leader, Escape from the composer goes to Vltra (cancel)', () => {
    const { frameDocument } = chatFrame

    frameDocument.querySelector('[role="dialog"]')?.remove()

    const composer = frameDocument.createElement('div')

    composer.dataset['component'] = 'composer-editor'
    composer.contentEditable = 'true'
    frameDocument.body.append(composer)
    chatFrame.awaitNextKey()
    chatFrame.press('Escape', composer)

    expect(chatFrame.vltra).toEqual(['Escape'])
  })

  it("gives Vltra ⌘K and ⌘/ even while typing; ⌘P (OpenCode's palette) stays the chat's", () => {
    const textarea = chatFrame.frameDocument.querySelector('textarea')

    if (textarea === null) throw new Error('missing fixture')

    chatFrame.press('k', textarea, { code: 'KeyK', metaKey: true })
    chatFrame.press('/', textarea, { code: 'Slash', metaKey: true })
    chatFrame.press('p', textarea, { code: 'KeyP', metaKey: true })

    // `⌘/` reaches Vltra (nothing in this fixture takes it, so the chat sees it too).
    expect(chatFrame.vltra).toEqual(['k', '/'])
    expect(chatFrame.chat).toEqual(['/', 'p'])
  })

  it("keeps the browser's tab keys (⌘1–9, Ctrl+1–9) from OpenCode's tab strip", () => {
    const textarea = chatFrame.frameDocument.querySelector('textarea')

    if (textarea === null) throw new Error('missing fixture')

    const opencode: Array<string> = []

    // OpenCode's keybinds listen on its document in the capture phase (`command.tsx`).
    chatFrame.frameDocument.addEventListener('keydown', event => opencode.push(event.code), {
      capture: true
    })

    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      const event = chatFrame.press('2', textarea, { code: 'Digit2', ...modifier })

      // The browser still switches its tab.
      expect(event.defaultPrevented).toBe(false)
    }

    expect(opencode).toEqual([])
    expect(chatFrame.vltra).toEqual([])

    // ⌘P stays OpenCode's.
    chatFrame.press('p', textarea, { code: 'KeyP', metaKey: true })
    expect(opencode).toEqual(['KeyP'])
  })

  it('in the installed app, gives Vltra ⌘ + digits and action keys even while typing', () => {
    chatFrame.context.current = { ...chatFrame.context.current, installed: true }

    const textarea = chatFrame.frameDocument.querySelector('textarea')

    if (textarea === null) throw new Error('missing fixture')

    chatFrame.press('2', textarea, { code: 'Digit2', metaKey: true })
    chatFrame.press('j', textarea, { code: 'KeyJ', metaKey: true })
    // ⌘A selects all in the chat.
    chatFrame.press('a', textarea, { code: 'KeyA', metaKey: true })

    expect(chatFrame.vltra).toEqual(['2', 'j'])
    expect(chatFrame.chat).toEqual(['2', 'a'])
  })

  it('gives Vltra the leader (⌘G) even while typing', () => {
    const textarea = chatFrame.frameDocument.querySelector('textarea')

    if (textarea === null) throw new Error('missing fixture')

    // Replayed on Vltra's document, where the shell's capture listener takes it.
    chatFrame.press('g', textarea, { code: 'KeyG', metaKey: true })

    expect(chatFrame.vltra).toEqual(['g'])
  })

  it.each([true, false])(
    'lets focused Find step and close, then restores the leader (Mac: %s)',
    mac => {
      const { frameDocument, context, press, chat, vltra } = chatFrame
      const field = frameDocument.querySelector('textarea')

      if (!field) throw new Error('missing fixture')

      context.current = { ...context.current, mac, installed: true }
      const root = frameDocument.documentElement
      const chord = { code: 'KeyG', metaKey: mac, ctrlKey: !mac }
      root.dataset['route'] = 'ses_a'
      root.toggleAttribute('data-find', true)
      press('g', field, chord)
      press('G', field, { ...chord, shiftKey: true })
      press('j', field)
      press('Escape', field)
      expect(chat).toEqual(['g', 'G', 'j', 'Escape'])
      expect(vltra).toEqual([])

      root.toggleAttribute('data-find', false)
      press('g', field, chord)
      expect(vltra).toEqual(['g'])
      expect(press('Escape', field).defaultPrevented).toBe(true)
      expect(chat.filter(key => key === 'Escape')).toHaveLength(1)
    }
  )

  it('keeps Ctrl+G as the Mac leader and lets a pending leader cancel in Find', () => {
    const { frameDocument, context, press, vltra, awaitNextKey } = chatFrame
    context.current = { ...context.current, mac: true }
    frameDocument.documentElement.toggleAttribute('data-find', true)
    press('g', undefined, { code: 'KeyG', ctrlKey: true })
    awaitNextKey()
    press('Escape')
    expect(vltra).toEqual(['g', 'Escape'])
  })

  it("hands Vltra the key after the leader, ahead of OpenCode's own keys, while typing", () => {
    const textarea = chatFrame.frameDocument.querySelector('textarea')

    if (textarea === null) throw new Error('missing fixture')

    const opencode: Array<string> = []

    const takeDigit = (event: KeyboardEvent) => {
      if (event.code === 'Digit3') event.preventDefault()
    }

    // OpenCode's keybinds listen on its document in the capture phase (`command.tsx`).
    chatFrame.frameDocument.addEventListener('keydown', event => opencode.push(event.code), {
      capture: true
    })
    document.addEventListener('keydown', takeDigit)
    onTestFinished(() => document.removeEventListener('keydown', takeDigit))

    // Typing: `3` is the chat's.
    chatFrame.press('3', textarea, { code: 'Digit3' })
    expect(chatFrame.vltra).toEqual([])

    // After the leader (the shell passes it to the mount): Vltra's.
    chatFrame.awaitNextKey()

    const event = chatFrame.press('3', textarea, { code: 'Digit3' })

    expect(event.defaultPrevented).toBe(true)
    expect(chatFrame.vltra).toEqual(['3'])
    expect(opencode).toEqual(['Digit3'])
    expect(chatFrame.chat).toEqual(['3'])
  })

  it('stops forwarding once detached', () => {
    chatFrame.detach?.()
    chatFrame.press('j')

    expect(chatFrame.vltra).toEqual([])
    expect(chatFrame.chat).toEqual(['j'])
  })
})
