// The dashboard's customizable shortcuts (Settings → Keyboard shortcuts): what each action is
// bound to, kept as the user's overrides of the defaults in the settings file, so every device
// gets them. Two kinds: plain keys, read by the character they type (`event.key`: `j`, `?`), and
// `⌘` chords, read by the physical key (`event.code`: `KeyK`), since Option and some layouts
// change the character. Escape, Enter, the arrows and `⌘⌥1`–`⌘⌥9` are fixed. Pure.

import { Data } from 'effect'

/** Actions on a plain key (no modifiers; Shift only as part of the character, like `?`). */
export const keyActions = [
  'down',
  'up',
  'done',
  'snooze',
  'new',
  'insert',
  'filter',
  'help',
  'tabAgents',
  'tabProjects',
  'tabStats',
  'tabSettings',
  'shorterRange',
  'longerRange'
] as const

export type KeyAction = (typeof keyActions)[number]

/** Actions on a `⌘` chord (also `Ctrl` off the Mac for some, `chordTakesCtrl`). */
export const chordActions = ['launcher', 'helpChord', 'doneChord', 'insertChord'] as const

export type ChordAction = (typeof chordActions)[number]

export type ShortcutAction = KeyAction | ChordAction

export const defaultKeys: Readonly<Record<KeyAction, string>> = {
  down: 'j',
  up: 'k',
  done: 'h',
  snooze: 's',
  new: 'n',
  insert: 'i',
  filter: '/',
  help: '?',
  tabAgents: '1',
  tabProjects: '2',
  tabStats: '3',
  tabSettings: '4',
  shorterRange: '[',
  longerRange: ']'
}

/** By `event.code`. */
export const defaultChords: Readonly<Record<ChordAction, string>> = {
  launcher: 'KeyK',
  helpChord: 'Slash',
  doneChord: 'KeyD',
  insertChord: 'KeyI'
}

export const shortcutLabels: Readonly<Record<ShortcutAction, string>> = {
  down: 'Move down',
  up: 'Move up',
  done: 'Mark done',
  snooze: 'Snooze',
  new: 'New session',
  insert: 'Type in the chat',
  filter: 'Project filter',
  help: 'Shortcuts',
  tabAgents: 'Agents tab',
  tabProjects: 'Projects tab',
  tabStats: 'Stats tab',
  tabSettings: 'Settings tab',
  shorterRange: 'Shorter range (Stats)',
  longerRange: 'Longer range (Stats)',
  launcher: 'New session',
  helpChord: 'Shortcuts',
  doneChord: 'Mark done',
  insertChord: 'Type in the chat'
}

/**
 * Whether `Ctrl` (off the Mac) also makes the chord: the launcher's and the shortcuts' do (no field
 * uses them); `⌘D` and `⌘I` do not (`Ctrl+D` and `Ctrl+I` are the fields' and the OS's).
 */
const chordTakesCtrl: Readonly<Record<ChordAction, boolean>> = {
  launcher: true,
  helpChord: true,
  doneChord: false,
  insertChord: false
}

/** The user's bindings that differ from the defaults, as the settings file keeps them. */
export type KeymapOverrides = { readonly [Action in ShortcutAction]?: string }

/** Every action's binding: plain keys by character, chords by physical key. */
export type Keymap = {
  readonly keys: Readonly<Record<KeyAction, string>>
  readonly chords: Readonly<Record<ChordAction, string>>
}

export const isKeyAction = (action: string): action is KeyAction =>
  keyActions.some(known => known === action)

export const isChordAction = (action: string): action is ChordAction =>
  chordActions.some(known => known === action)

const punctuation = new Map([
  ['Slash', '/'],
  ['Period', '.'],
  ['Comma', ','],
  ['Semicolon', ';'],
  ['Quote', "'"],
  ['BracketLeft', '['],
  ['BracketRight', ']'],
  ['Backslash', '\\'],
  ['Minus', '-'],
  ['Equal', '='],
  ['Backquote', '`']
])

/** The character a chord's physical key types unshifted on a US layout; none for other keys. */
export const chordChar = (code: string): string | undefined => {
  const letter = /^Key([A-Z])$/.exec(code)?.[1]

  return letter === undefined ? punctuation.get(code) : letter.toLowerCase()
}

/**
 * `⌘` keys Vltra leaves alone: the browser's (copy, paste, find, tabs, windows, reload, address
 * bar, select all, undo) and OpenCode's palette (`⌘P`). Digits are the browser's tabs (`⌘1`–`⌘9`).
 */
const reservedChords: ReadonlyArray<string> = [
  'KeyA',
  'KeyC',
  'KeyF',
  'KeyL',
  'KeyN',
  'KeyP',
  'KeyQ',
  'KeyR',
  'KeyT',
  'KeyV',
  'KeyW',
  'KeyX',
  'KeyZ'
]

/** Why `key` cannot be a plain key's binding, if it cannot: one visible character. */
export const keyProblem = (key: string): string | undefined =>
  Array.from(key).length === 1 && key.trim() !== '' ? undefined : 'Press a single key'

/** Why `code` cannot be a chord's binding, if it cannot. */
export const chordProblem = (code: string): string | undefined => {
  const char = chordChar(code)

  if (char === undefined) return 'Use ⌘ with a letter or punctuation key'

  return reservedChords.includes(code) ? `⌘${char.toUpperCase()} belongs to the browser` : undefined
}

const problemOf = (action: ShortcutAction, binding: string) =>
  isChordAction(action) ? chordProblem(binding) : keyProblem(binding)

/** The defaults with the overrides that are valid; an invalid one (an old file) stays default. */
export const resolveKeymap = (overrides: KeymapOverrides): Keymap => {
  const keys: Record<KeyAction, string> = { ...defaultKeys }
  const chords: Record<ChordAction, string> = { ...defaultChords }

  for (const action of keyActions) {
    const key = overrides[action]

    if (key !== undefined && keyProblem(key) === undefined) keys[action] = key
  }

  for (const action of chordActions) {
    const code = overrides[action]

    if (code !== undefined && chordProblem(code) === undefined) chords[action] = code
  }

  return { keys, chords }
}

export const defaultKeymap: Keymap = resolveKeymap({})

/** `action`'s binding in `keymap`. */
export const bindingOf = (keymap: Keymap, action: ShortcutAction): string =>
  isChordAction(action) ? keymap.chords[action] : keymap.keys[action]

/** The plain-key action `key` (an `event.key`) runs, if any. */
export const actionForKey = (keymap: Keymap, key: string): KeyAction | undefined =>
  keyActions.find(action => keymap.keys[action] === key)

export type ChordEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>

const chordMatches = (event: ChordEvent, action: ChordAction, code: string): boolean => {
  const char = chordChar(code)
  const modifier = event.metaKey ? !event.ctrlKey : event.ctrlKey && chordTakesCtrl[action]

  if (!modifier || event.altKey || char === undefined) return false

  // Shift changes a letter chord (`⌘⇧K` is not `⌘K`); punctuation may need it on some layouts
  // (Spanish types `/` with `⇧7`), so its character counts too.
  if (event.shiftKey && /[a-z]/.test(char)) return false

  return (event.code === code && !event.shiftKey) || event.key.toLowerCase() === char
}

/** The chord action `event` makes, if any. */
export const actionForChord = (keymap: Keymap, event: ChordEvent): ChordAction | undefined =>
  chordActions.find(action => chordMatches(event, action, keymap.chords[action]))

/** How a binding reads: `j`, `?`, `⌘K`, `⌘/`. */
export const bindingLabel = (action: ShortcutAction, binding: string): string =>
  isChordAction(action) ? `⌘${(chordChar(binding) ?? binding).toUpperCase()}` : binding

/** `action`'s binding in `keymap`, as it reads. */
export const shortcutLabel = (keymap: Keymap, action: ShortcutAction): string =>
  bindingLabel(action, bindingOf(keymap, action))

const sameKind = (left: ShortcutAction, right: ShortcutAction) =>
  isChordAction(left) === isChordAction(right)

/** Only what differs from the defaults (and every action once). */
const normalized = (keymap: Keymap): KeymapOverrides =>
  Object.fromEntries(
    [...keyActions, ...chordActions].flatMap(action => {
      const binding = bindingOf(keymap, action)

      return binding === bindingOf(defaultKeymap, action) ? [] : [[action, binding] as const]
    })
  )

/** A rebind's outcome: the new overrides (and the action that took the old binding), or why not. */
export type Rebind = Data.TaggedEnum<{
  Rebound: {
    readonly overrides: KeymapOverrides
    readonly swapped: ShortcutAction | undefined
  }
  Invalid: { readonly reason: string }
}>

export const Rebind = Data.taggedEnum<Rebind>()

/**
 * Binds `action` to `binding`. An action of the same kind already on it takes `action`'s old
 * binding in exchange (`swapped`), so no two actions share one.
 */
export const rebind = (
  overrides: KeymapOverrides,
  action: ShortcutAction,
  binding: string
): Rebind => {
  const problem = problemOf(action, binding)

  if (problem !== undefined) return Rebind.Invalid({ reason: problem })

  const keymap = resolveKeymap(overrides)
  const old = bindingOf(keymap, action)

  const swapped = [...keyActions, ...chordActions].find(
    other => other !== action && sameKind(other, action) && bindingOf(keymap, other) === binding
  )

  const changes = new Map<ShortcutAction, string>([[action, binding]])

  if (swapped !== undefined) changes.set(swapped, old)

  const next = resolveKeymap({ ...normalized(keymap), ...Object.fromEntries(changes) })

  return Rebind.Rebound({ overrides: normalized(next), swapped })
}

/** Back to `action`'s default (swapping with whichever action holds it now). */
export const resetShortcut = (overrides: KeymapOverrides, action: ShortcutAction): Rebind =>
  rebind(overrides, action, bindingOf(defaultKeymap, action))
