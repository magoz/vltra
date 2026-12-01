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
  leaderLabel,
  pressLabel,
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
  it('starts on the defaults: keys after the leader by character, chords by physical key', () => {
    expect(actionForKey(defaultKeymap, 'j')).toBe('down')
    expect(actionForKey(defaultKeymap, '?')).toBe('help')
    expect(actionForKey(defaultKeymap, 'x')).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyK', 'k'))).toBe('launcher')
    expect(actionForChord(defaultKeymap, chord('KeyG', 'g'))).toBe('leader')
    // ⌘D stays the browser's (bookmark), ⌘1 too (its tabs).
    expect(actionForChord(defaultKeymap, chord('KeyD', 'd'))).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('Digit1', '1'))).toBeUndefined()
    expect(actionForKey(defaultKeymap, 'a')).toBe('goAgents')
    expect(actionForKey(defaultKeymap, 't')).toBe('goStats')
    expect(actionForKey(defaultKeymap, ',')).toBe('goSettings')
    expect(shortcutLabel(defaultKeymap, 'launcher')).toBe('⌘K')
    expect(shortcutLabel(defaultKeymap, 'snooze')).toBe('s')
    expect(leaderLabel(defaultKeymap)).toBe('⌘G')
    expect(pressLabel(defaultKeymap, 'done')).toBe('⌘G h')
    expect(pressLabel(defaultKeymap, 'launcher')).toBe('⌘K')
  })

  it('takes ⌘ or Ctrl (⌃ on the Mac) for the chords, never both or with ⌥', () => {
    const ctrl = { metaKey: false, ctrlKey: true }

    expect(actionForChord(defaultKeymap, chord('KeyK', 'k', ctrl))).toBe('launcher')
    expect(actionForChord(defaultKeymap, chord('KeyG', 'g', ctrl))).toBe('leader')
    expect(actionForChord(defaultKeymap, chord('KeyG', 'g', { ctrlKey: true }))).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyG', 'G', { shiftKey: true }))).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyK', 'k', { ctrlKey: true }))).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyK', 'k', { altKey: true }))).toBeUndefined()
    expect(actionForChord(defaultKeymap, chord('KeyK', 'K', { shiftKey: true }))).toBeUndefined()
  })

  it('applies valid overrides and leaves invalid ones on the default', () => {
    const keymap = resolveKeymap({
      down: 'n',
      done: 'too long',
      snooze: '3',
      launcher: 'KeyC',
      leader: 'Quote',
      goStats: 'y'
    })

    expect(actionForKey(keymap, 'n')).toBe('down')
    expect(actionForKey(keymap, 'h')).toBe('done')
    // 1–9 open sessions: never an action's.
    expect(actionForKey(keymap, 's')).toBe('snooze')
    expect(shortcutLabel(keymap, 'launcher')).toBe('⌘K')
    expect(actionForChord(keymap, chord('Quote', "'"))).toBe('leader')
    expect(pressLabel(keymap, 'goStats')).toBe("⌘' y")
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
    const { overrides, swapped } = rebound(rebind({}, 'leader', 'KeyK'))

    expect(swapped).toBe('launcher')
    expect(overrides).toEqual({ leader: 'KeyK', launcher: 'KeyG' })
    // `k` after the leader is a different binding: `up` keeps it.
    expect(actionForKey(resolveKeymap(overrides), 'k')).toBe('up')
  })

  it('swaps a tab key with the action on its key', () => {
    const { overrides, swapped } = rebound(rebind({}, 'goStats', 's'))

    expect(swapped).toBe('snooze')
    expect(overrides).toEqual({ goStats: 's', snooze: 't' })
  })

  it('refuses what cannot be bound, changing nothing', () => {
    expect(rebind({}, 'launcher', 'KeyC')).toEqual(
      Rebind.Invalid({ reason: '⌘C belongs to the browser' })
    )
    expect(rebind({}, 'down', 'Tab')).toEqual(Rebind.Invalid({ reason: 'Press a single key' }))
    expect(rebind({}, 'down', '3')).toEqual(Rebind.Invalid({ reason: '1–9 open the Nth session' }))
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
