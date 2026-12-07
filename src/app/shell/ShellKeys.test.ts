import { defaultKeymap, resolveKeymap } from '#domain/Keymap'
import { defaultSettings } from '#domain/Vltra'
import { describe, expect, it } from '@effect/vitest'
import { AsyncResult } from 'effect/reactivity'
import { keyMessage } from './Shell.ts'
import { ShellMessage } from './ShellModel.ts'
import type { ShellModel } from './ShellModel.ts'
import { shellState } from './ShellState.ts'
import { liveOf, noLaunchers, shellAt } from './testing/ShellFixtures.ts'

// The Agents tab's keys (the Next app's `use-keys.test.tsx` for this slice): which key means what,
// and which ones it leaves to the page.

const stateOf = (model: ShellModel) =>
  shellState(model, {
    live: AsyncResult.success(liveOf()),
    settings: AsyncResult.success(defaultSettings),
    launcher: AsyncResult.success(noLaunchers)
  })

const press = (key: string, fields: Partial<Parameters<typeof keyMessage>[2]> = {}) => ({
  key,
  ctrl: false,
  meta: false,
  alt: false,
  editable: false,
  defaultPrevented: false,
  ...fields
})

const nothingOpen = stateOf(shellAt('/'))

const open = (sessionID: string) => stateOf(shellAt(`/?session=${sessionID}`))

describe('keyMessage', () => {
  it('moves with j / k and the arrows, opens the filter with /, the Nth with 1–9', () => {
    expect(keyMessage(defaultKeymap, nothingOpen, press('j'))).toEqual(
      ShellMessage.PressedKey({ key: 'down' })
    )
    expect(keyMessage(defaultKeymap, nothingOpen, press('ArrowUp'))).toEqual(
      ShellMessage.PressedKey({ key: 'up' })
    )
    expect(keyMessage(defaultKeymap, nothingOpen, press('/'))).toEqual(
      ShellMessage.PressedKey({ key: 'filter' })
    )
    expect(keyMessage(defaultKeymap, nothingOpen, press('3'))).toEqual(
      ShellMessage.PressedSessionKey({ index: 2 })
    )
  })

  it('e and s act on the open session only when it is finished; Escape only with one open', () => {
    expect(keyMessage(defaultKeymap, open('ses_a'), press('e'))).toEqual(
      ShellMessage.PressedKey({ key: 'done' })
    )
    expect(keyMessage(defaultKeymap, open('ses_a'), press('s'))).toEqual(
      ShellMessage.PressedKey({ key: 'snooze' })
    )
    expect(keyMessage(defaultKeymap, open('ses_blocked'), press('e'))).toBeUndefined()
    expect(keyMessage(defaultKeymap, open('ses_busy'), press('s'))).toBeUndefined()
    expect(keyMessage(defaultKeymap, nothingOpen, press('e'))).toBeUndefined()
    expect(keyMessage(defaultKeymap, nothingOpen, press('Escape'))).toBeUndefined()
    expect(keyMessage(defaultKeymap, open('ses_a'), press('Escape'))).toEqual(
      ShellMessage.PressedKey({ key: 'escape' })
    )
    // Enter folds the header under the cursor; without a cursor it is the page's.
    expect(keyMessage(defaultKeymap, nothingOpen, press('Enter'))).toBeUndefined()
    expect(
      keyMessage(
        defaultKeymap,
        stateOf(shellAt('/', { cursor: { key: 'section:working', index: 3, under: null } })),
        press('Enter')
      )
    ).toEqual(ShellMessage.PressedKey({ key: 'enter' }))
  })

  it('leaves keys with a modifier, keys already handled, and typing (but Escape)', () => {
    expect(keyMessage(defaultKeymap, nothingOpen, press('j', { meta: true }))).toBeUndefined()
    expect(keyMessage(defaultKeymap, nothingOpen, press('j', { ctrl: true }))).toBeUndefined()
    expect(
      keyMessage(defaultKeymap, nothingOpen, press('j', { defaultPrevented: true }))
    ).toBeUndefined()
    expect(keyMessage(defaultKeymap, nothingOpen, press('j', { editable: true }))).toBeUndefined()
    expect(keyMessage(defaultKeymap, open('ses_a'), press('Escape', { editable: true }))).toEqual(
      ShellMessage.PressedKey({ key: 'escape' })
    )
  })

  it('reads the user’s keymap', () => {
    const keymap = resolveKeymap({ down: 'n', done: 'x' })

    expect(keyMessage(keymap, nothingOpen, press('n'))).toEqual(
      ShellMessage.PressedKey({ key: 'down' })
    )
    expect(keyMessage(keymap, open('ses_a'), press('x'))).toEqual(
      ShellMessage.PressedKey({ key: 'done' })
    )
    expect(keyMessage(keymap, open('ses_a'), press('e'))).toBeUndefined()
  })
})
