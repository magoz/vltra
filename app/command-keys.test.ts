import { describe, expect, it } from 'vitest'
import { isHelpKey, isLauncherKey, isLeaderKey } from '@/app/command-keys'
import { defaultKeymap, resolveKeymap } from '@/lib/data/vltra/keymap'

const chord = (
  code: string,
  key: string,
  mods: { shift?: boolean; ctrl?: boolean; alt?: boolean; meta?: boolean } = {}
) => ({
  key,
  code,
  metaKey: mods.meta ?? true,
  shiftKey: mods.shift ?? false,
  ctrlKey: mods.ctrl ?? false,
  altKey: mods.alt ?? false
})

describe('Vltra’s ⌘ chords', () => {
  it('⌘G and ⌃G (Ctrl+G off the Mac) are the leader', () => {
    expect(isLeaderKey(chord('KeyG', 'g'), defaultKeymap)).toBe(true)
    expect(isLeaderKey(chord('KeyG', 'g', { meta: false, ctrl: true }), defaultKeymap)).toBe(true)
    expect(isLeaderKey(chord('KeyG', 'g', { alt: true }), defaultKeymap)).toBe(false)
    expect(isLeaderKey(chord('KeyG', 'g', { meta: false }), defaultKeymap)).toBe(false)
    // ⌘⇧G stays the browser's (find previous).
    expect(isLeaderKey(chord('KeyG', 'G', { shift: true }), defaultKeymap)).toBe(false)
  })

  it('⌘K / Ctrl+K and ⌘/ by default, by physical key or by the character it types', () => {
    expect(isLauncherKey(chord('KeyK', 'k'), defaultKeymap)).toBe(true)
    expect(isLauncherKey(chord('KeyK', 'k', { meta: false, ctrl: true }), defaultKeymap)).toBe(true)
    expect(isLauncherKey(chord('KeyK', 'K', { shift: true }), defaultKeymap)).toBe(false)
    expect(isHelpKey(chord('Slash', '/'), defaultKeymap)).toBe(true)
    // Spanish: ⇧7 types `/`.
    expect(isHelpKey(chord('Digit7', '/', { shift: true }), defaultKeymap)).toBe(true)
  })

  it('leaves ⌘1–⌘9, ⌘D and ⌘I to the browser', () => {
    for (const [code, key] of [
      ['Digit1', '1'],
      ['KeyD', 'd'],
      ['KeyI', 'i']
    ] as const) {
      const event = chord(code, key)

      expect([
        isLeaderKey(event, defaultKeymap),
        isLauncherKey(event, defaultKeymap),
        isHelpKey(event, defaultKeymap)
      ]).toEqual([false, false, false])
    }
  })

  it('follow the keymap', () => {
    const moved = resolveKeymap({ leader: 'Quote', launcher: 'KeyO' })

    expect(isLeaderKey(chord('Quote', "'"), moved)).toBe(true)
    expect(isLeaderKey(chord('KeyG', 'g'), moved)).toBe(false)
    expect(isLauncherKey(chord('KeyO', 'o'), moved)).toBe(true)
    expect(isLauncherKey(chord('KeyK', 'k'), moved)).toBe(false)
  })
})
