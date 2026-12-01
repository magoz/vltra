import { describe, expect, it } from 'vitest'
import {
  actionForChord,
  actionForKey,
  chordProblem,
  defaultKeymap,
  keyProblem,
  Rebind,
  rebind,
  resetShortcut,
  resolveKeymap,
  shortcutLabel
} from '@/lib/data/vltra/keymap'
import type { ChordEvent, KeymapOverrides } from '@/lib/data/vltra/keymap'

const chord = (code: string, key: string, mods: Partial<ChordEvent> = {}): ChordEvent => ({
  code,
  key,
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods
})

/** The overrides a rebind kept, or a failure naming why it did not. */
const rebound = (result: Rebind) =>
  Rebind.$match(result, {
    Rebound: ({ overrides, swapped }) => ({ overrides, swapped }),
    Invalid: ({ reason }) => {
      throw new Error(`refused: ${reason}`)
    }
  })

describe('keymap', () => {
  it('starts on the defaults: plain keys by character, chords by physical key', () => {
    expect(actionForKey(defaultKeymap, 'j')).toBe('down')
    expect(actionForKey(defaultKeymap, '?')).toBe('help')
    expect(actionForKey(defaultKeymap, 'x')).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyK', 'k'))).toBe('launcher')
    expect(actionForChord(defaultKeymap, chord('KeyD', 'd'))).toBe('doneChord')
    expect(shortcutLabel(defaultKeymap, 'launcher')).toBe('⌘K')
    expect(shortcutLabel(defaultKeymap, 'helpChord')).toBe('⌘/')
    expect(shortcutLabel(defaultKeymap, 'snooze')).toBe('s')
  })

  it('takes Ctrl for the launcher and the shortcuts only, never with ⌘ or ⌥', () => {
    const ctrl = { metaKey: false, ctrlKey: true }

    expect(actionForChord(defaultKeymap, chord('KeyK', 'k', ctrl))).toBe('launcher')
    expect(actionForChord(defaultKeymap, chord('KeyD', 'd', ctrl))).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyK', 'k', { ctrlKey: true }))).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyK', 'k', { altKey: true }))).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyK', 'K', { shiftKey: true }))).toBeUndefined()
  })

  it('applies valid overrides and leaves invalid ones on the default', () => {
    const keymap = resolveKeymap({
      down: 'n',
      done: 'too long',
      launcher: 'KeyC',
      doneChord: 'KeyE'
    })

    expect(actionForKey(keymap, 'n')).toBe('down')
    expect(actionForKey(keymap, 'h')).toBe('done')
    expect(shortcutLabel(keymap, 'launcher')).toBe('⌘K')
    expect(actionForChord(keymap, chord('KeyE', 'e'))).toBe('doneChord')
  })

  it('says why a binding cannot be used', () => {
    expect(keyProblem('j')).toBeUndefined()
    expect(keyProblem(' ')).toBe('Press a single key')
    expect(keyProblem('Tab')).toBe('Press a single key')
    expect(chordProblem('KeyE')).toBeUndefined()
    expect(chordProblem('Period')).toBeUndefined()
    expect(chordProblem('KeyW')).toBe('⌘W belongs to the browser')
    expect(chordProblem('KeyP')).toBe('⌘P belongs to the browser')
    expect(chordProblem('Digit1')).toBe('Use ⌘ with a letter or punctuation key')
  })
})

describe('rebind', () => {
  it('keeps only what differs from the defaults', () => {
    expect(rebound(rebind({}, 'snooze', 'z'))).toEqual({
      overrides: { snooze: 'z' },
      swapped: undefined
    })
    expect(rebound(rebind({ snooze: 'z' }, 'snooze', 's')).overrides).toEqual({})
  })

  it('swaps with the action already on the key, so no two share one', () => {
    const { overrides, swapped } = rebound(rebind({}, 'down', 'k'))

    expect(swapped).toBe('up')
    expect(overrides).toEqual({ down: 'k', up: 'j' })

    const keymap = resolveKeymap(overrides)

    expect(actionForKey(keymap, 'k')).toBe('down')
    expect(actionForKey(keymap, 'j')).toBe('up')
  })

  it('swaps chords with chords only', () => {
    const { overrides, swapped } = rebound(rebind({}, 'doneChord', 'KeyK'))

    expect(swapped).toBe('launcher')
    expect(overrides).toEqual({ doneChord: 'KeyK', launcher: 'KeyD' })
    // A plain `k` is a different binding: `up` keeps it.
    expect(actionForKey(resolveKeymap(overrides), 'k')).toBe('up')
  })

  it('refuses what cannot be bound, changing nothing', () => {
    expect(rebind({}, 'launcher', 'KeyC')).toEqual(
      Rebind.Invalid({ reason: '⌘C belongs to the browser' })
    )
    expect(rebind({}, 'down', 'Tab')).toEqual(Rebind.Invalid({ reason: 'Press a single key' }))
  })

  it('resets one action, swapping back with whichever action holds its default now', () => {
    const swapped: KeymapOverrides = { down: 'k', up: 'j' }

    expect(rebound(resetShortcut(swapped, 'down'))).toEqual({ overrides: {}, swapped: 'up' })
    expect(rebound(resetShortcut({ snooze: 'z' }, 'snooze'))).toEqual({
      overrides: {},
      swapped: undefined
    })
  })
})
