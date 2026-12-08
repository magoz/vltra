import { defaultKeymap, resolveKeymap } from '#domain/Keymap'
import type { VltraScreen } from '#domain/VltraHref'
import { defaultSettings } from '#domain/Vltra'
import { describe, expect, it } from '@effect/vitest'
import { AsyncResult } from 'effect/reactivity'
import { ShellMessage } from './ShellModel.ts'
import type { ShellModel } from './ShellModel.ts'
import { capturedKeyMessage, pressedKeyMessage } from './ShellKeys.ts'
import type { KeyContext, KeyPress } from './ShellKeys.ts'
import { shellState } from './ShellState.ts'
import { liveOf, noLaunchers, shellAt } from './testing/ShellFixtures.ts'

// The dashboard's keys (the Next app's `use-keys`, `leader-keys`, `command-keys` and
// `agents-tab` key tests): which key means what where, and which ones it leaves to the page.

const contextAt = (
  url: string,
  fields: Partial<ShellModel> = {},
  options: Partial<Omit<KeyContext, 'state'>> = {}
): KeyContext => ({
  keymap: defaultKeymap,
  state: shellState(shellAt(url, fields), {
    live: AsyncResult.success(liveOf()),
    settings: AsyncResult.success(defaultSettings),
    launcher: AsyncResult.success(noLaunchers)
  }),
  screen: screenAt(url),
  installed: false,
  mac: false,
  leaderAt: null,
  controlFocused: false,
  phone: false,
  ...options
})

const screenAt = (url: string): VltraScreen => {
  const view = new URL(url, 'https://vltra.test').searchParams.get('view')

  return view === 'projects' || view === 'stats' || view === 'settings' ? view : 'agents'
}

const press = (key: string, fields: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: '',
  shift: false,
  ctrl: false,
  meta: false,
  alt: false,
  editable: false,
  defaultPrevented: false,
  modal: false,
  timeStamp: 0,
  ...fields
})

const key = (name: Parameters<typeof ShellMessage.PressedKey>[0]['key']) =>
  ShellMessage.PressedKey({ key: name })

const agents = contextAt('/')

const open = (sessionID: string) => contextAt(`/?session=${sessionID}`)

describe('pressedKeyMessage', () => {
  it('moves with j / k and the arrows, opens the filter with /, the Nth with 1–9', () => {
    expect(pressedKeyMessage(agents, press('j'))).toEqual(key('down'))
    expect(pressedKeyMessage(agents, press('ArrowUp'))).toEqual(key('up'))
    expect(pressedKeyMessage(agents, press('/'))).toEqual(key('filter'))
    expect(pressedKeyMessage(agents, press('3'))).toEqual(
      ShellMessage.PressedSessionKey({ index: 2 })
    )
  })

  it('e and s act on the open session only when it is finished; Escape only with one open', () => {
    expect(pressedKeyMessage(open('ses_a'), press('e'))).toEqual(key('done'))
    expect(pressedKeyMessage(open('ses_a'), press('s'))).toEqual(key('snooze'))
    expect(pressedKeyMessage(open('ses_blocked'), press('e'))).toBeUndefined()
    expect(pressedKeyMessage(open('ses_busy'), press('s'))).toBeUndefined()
    expect(pressedKeyMessage(agents, press('e'))).toBeUndefined()
    expect(pressedKeyMessage(agents, press('Escape'))).toBeUndefined()
    expect(pressedKeyMessage(open('ses_a'), press('Escape'))).toEqual(key('escape'))
    // Enter folds the header under the cursor; without a cursor it is the page's.
    expect(pressedKeyMessage(agents, press('Enter'))).toBeUndefined()

    const onHeader = contextAt('/', {
      cursor: { key: 'section:working', index: 3, under: null }
    })

    expect(pressedKeyMessage(onHeader, press('Enter'))).toEqual(key('enter'))

    // Enter on a focused link or button is that control's, cursor or not; after the leader,
    // Vltra's.
    const onControl = { ...onHeader, controlFocused: true }

    expect(pressedKeyMessage(onControl, press('Enter'))).toBeUndefined()
    expect(
      capturedKeyMessage({ ...onControl, leaderAt: 0 }, press('Enter', { timeStamp: 100 }))
    ).toEqual(key('enter'))
  })

  it('the chat keys (i, u, d, G) only with a session open', () => {
    expect(pressedKeyMessage(open('ses_a'), press('i'))).toEqual(key('insert'))
    expect(pressedKeyMessage(open('ses_a'), press('u'))).toEqual(key('scrollUp'))
    expect(pressedKeyMessage(open('ses_a'), press('d'))).toEqual(key('scrollDown'))
    expect(pressedKeyMessage(open('ses_a'), press('G', { shift: true }))).toEqual(key('scrollEnd'))
    expect(pressedKeyMessage(agents, press('i'))).toBeUndefined()
  })

  it('the shell: c the launcher, ? the shortcuts, a / p / t / , the other tabs', () => {
    expect(pressedKeyMessage(agents, press('c'))).toEqual(key('new'))
    expect(pressedKeyMessage(agents, press('?', { shift: true }))).toEqual(key('help'))
    expect(pressedKeyMessage(agents, press('p'))).toEqual(key('goProjects'))
    expect(pressedKeyMessage(agents, press(','))).toEqual(key('goSettings'))
    expect(pressedKeyMessage(agents, press('a'))).toBeUndefined()

    const stats = contextAt('/?view=stats')

    expect(pressedKeyMessage(stats, press('a'))).toEqual(key('goAgents'))
    expect(pressedKeyMessage(stats, press('t'))).toBeUndefined()
    // Agents' own keys wait for Agents; 1–9 open the Nth that needs me from any tab.
    expect(pressedKeyMessage(stats, press('j'))).toBeUndefined()
    expect(pressedKeyMessage(stats, press('1'))).toEqual(
      ShellMessage.PressedSessionKey({ index: 0 })
    )
  })

  it('⌘K and ⌘/ (Ctrl off the Mac) work while typing, in a dialog too', () => {
    expect(
      pressedKeyMessage(agents, press('k', { code: 'KeyK', meta: true, editable: true }))
    ).toEqual(key('new'))
    expect(
      pressedKeyMessage(agents, press('/', { code: 'Slash', ctrl: true, modal: true }))
    ).toEqual(key('help'))
    // ⌘P stays OpenCode's and the browser's.
    expect(pressedKeyMessage(agents, press('p', { code: 'KeyP', meta: true }))).toBeUndefined()
  })

  it('leaves keys with a modifier, keys already handled, dialogs, and typing (but Escape)', () => {
    expect(pressedKeyMessage(agents, press('j', { meta: true }))).toBeUndefined()
    expect(pressedKeyMessage(agents, press('j', { ctrl: true }))).toBeUndefined()
    expect(pressedKeyMessage(agents, press('j', { defaultPrevented: true }))).toBeUndefined()
    expect(pressedKeyMessage(agents, press('j', { modal: true }))).toBeUndefined()
    expect(pressedKeyMessage(agents, press('j', { editable: true }))).toBeUndefined()
    expect(pressedKeyMessage(open('ses_a'), press('Escape', { editable: true }))).toEqual(
      key('escape')
    )
  })

  it('reads the user’s keymap', () => {
    const custom = { ...agents, keymap: resolveKeymap({ down: 'n', launcher: 'KeyO' }) }

    expect(pressedKeyMessage(custom, press('n'))).toEqual(key('down'))
    expect(pressedKeyMessage(custom, press('j'))).toBeUndefined()
    expect(pressedKeyMessage(custom, press('o', { code: 'KeyO', meta: true }))).toEqual(key('new'))
  })
})

describe('capturedKeyMessage', () => {
  const leader = press('g', { code: 'KeyG', meta: true, timeStamp: 1000 })

  it('⌘G (⌃G, Ctrl+G off the Mac) is the leader, typing or not, but not in a dialog', () => {
    expect(capturedKeyMessage(agents, leader)).toEqual(ShellMessage.PressedLeader({ at: 1000 }))
    expect(capturedKeyMessage(agents, { ...leader, meta: false, ctrl: true })).toEqual(
      ShellMessage.PressedLeader({ at: 1000 })
    )
    expect(capturedKeyMessage(agents, { ...leader, editable: true })).toEqual(
      ShellMessage.PressedLeader({ at: 1000 })
    )
    expect(capturedKeyMessage(agents, { ...leader, modal: true })).toBeUndefined()
    // Plain keys without the leader are the bubble listener's.
    expect(capturedKeyMessage(agents, press('j'))).toBeUndefined()
  })

  it('hands Vltra the key after it, while typing too, within 1.5 s', () => {
    const waiting = { ...agents, leaderAt: 1000 }

    expect(capturedKeyMessage(waiting, press('j', { editable: true, timeStamp: 1400 }))).toEqual(
      key('down')
    )
    expect(capturedKeyMessage(waiting, press('j', { timeStamp: 2600 }))).toBeUndefined()
    // Shift on its way to `?` keeps it waiting; `?` then opens the shortcuts.
    expect(capturedKeyMessage(waiting, press('Shift', { timeStamp: 1100 }))).toBeUndefined()
    expect(capturedKeyMessage(waiting, press('?', { shift: true, timeStamp: 1200 }))).toEqual(
      key('help')
    )
  })

  it('Escape cancels it, and a key that means nothing ends it, never typed', () => {
    const waiting = { ...agents, leaderAt: 1000 }

    expect(capturedKeyMessage(waiting, press('Escape', { timeStamp: 1100 }))).toEqual(
      ShellMessage.EndedLeader()
    )
    expect(capturedKeyMessage(waiting, press('x', { editable: true, timeStamp: 1100 }))).toEqual(
      ShellMessage.EndedLeader()
    )
  })

  it('in the installed app, ⌘ / ⌃ (Ctrl off the Mac) + a key is the leader then the key', () => {
    const app = { ...open('ses_a'), installed: true, mac: true }

    expect(
      capturedKeyMessage(app, press('e', { code: 'KeyE', ctrl: true, editable: true }))
    ).toEqual(key('done'))
    expect(capturedKeyMessage(app, press('3', { code: 'Digit3', meta: true }))).toEqual(
      ShellMessage.PressedSessionKey({ index: 2 })
    )
    // `⌘A`, `⌘C`: the editor's, even in the app.
    expect(capturedKeyMessage(app, press('a', { code: 'KeyA', meta: true }))).toBeUndefined()
    // In a browser tab, ⌘ + a key is the browser's.
    expect(
      capturedKeyMessage(open('ses_a'), press('e', { code: 'KeyE', ctrl: true }))
    ).toBeUndefined()
  })
})
