// The dashboard's customizable shortcuts (Settings → Keyboard shortcuts): what each action is
// bound to, kept as the user's overrides of the defaults in the settings file, so every device
// gets them. Plain keys, read by the character they type (`event.key`: `j`, `?`), act when you
// are not typing; `g` then a key goes to a tab (Gmail's "go to"); `1`–`9` open the Nth session.
// While you type (the chat, a field), the leader (`⌘;`, `Ctrl+;` off the Mac) makes the next key
// act as if you were not. The `⌘` chords are read by the physical key (`event.code`: `KeyK`),
// since Option and some layouts change the character. Escape, Enter, the arrows and `1`–`9` are
// fixed; `⌘1`–`⌘9` / `Ctrl+1`–`Ctrl+9` stay the browser's (its tabs). Pure.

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
  'go',
  'shorterRange',
  'longerRange'
] as const

export type KeyAction = (typeof keyActions)[number]

/** Actions on the key after `go` (`g`): the tabs. */
export const goActions = ['goAgents', 'goProjects', 'goStats', 'goSettings'] as const

export type GoAction = (typeof goActions)[number]

/** Actions on a `⌘` chord (`Ctrl` off the Mac), which work while typing too. */
export const chordActions = ['leader', 'launcher', 'helpChord'] as const

export type ChordAction = (typeof chordActions)[number]

export type ShortcutAction = KeyAction | GoAction | ChordAction

export const defaultKeys: Readonly<Record<KeyAction, string>> = {
  down: 'j',
  up: 'k',
  done: 'h',
  snooze: 's',
  new: 'n',
  insert: 'i',
  filter: '/',
  help: '?',
  go: 'g',
  shorterRange: '[',
  longerRange: ']'
}

export const defaultGoKeys: Readonly<Record<GoAction, string>> = {
  goAgents: 'a',
  goProjects: 'p',
  goStats: 's',
  goSettings: ','
}

/** By `event.code`. */
export const defaultChords: Readonly<Record<ChordAction, string>> = {
  leader: 'Semicolon',
  launcher: 'KeyK',
  helpChord: 'Slash'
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
  go: 'Go to (then a tab key)',
  shorterRange: 'Shorter range (Stats)',
  longerRange: 'Longer range (Stats)',
  goAgents: 'Agents',
  goProjects: 'Projects',
  goStats: 'Stats',
  goSettings: 'Settings',
  leader: 'Leader: the next key, while typing',
  launcher: 'New session',
  helpChord: 'Shortcuts'
}

/** The user's bindings that differ from the defaults, as the settings file keeps them. */
export type KeymapOverrides = { readonly [Action in ShortcutAction]?: string }

/** Every action's binding: plain keys and tab keys by character, chords by physical key. */
export type Keymap = {
  readonly keys: Readonly<Record<KeyAction, string>>
  readonly go: Readonly<Record<GoAction, string>>
  readonly chords: Readonly<Record<ChordAction, string>>
}

export const isKeyAction = (action: string): action is KeyAction =>
  keyActions.some(known => known === action)

export const isGoAction = (action: string): action is GoAction =>
  goActions.some(known => known === action)

export const isChordAction = (action: string): action is ChordAction =>
  chordActions.some(known => known === action)

const allActions: ReadonlyArray<ShortcutAction> = [...keyActions, ...goActions, ...chordActions]

/** `1`–`9`, which open the Nth session. */
export const sessionDigit = (key: string): number | undefined =>
  /^[1-9]$/.test(key) ? Number(key) - 1 : undefined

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

/** Why `key` cannot be a tab key's binding (after `g`), if it cannot: one visible character. */
export const goKeyProblem = (key: string): string | undefined =>
  Array.from(key).length === 1 && key.trim() !== '' ? undefined : 'Press a single key'

/** Why `key` cannot be a plain key's binding, if it cannot: one visible character, not `1`–`9`. */
export const keyProblem = (key: string): string | undefined =>
  goKeyProblem(key) ?? (sessionDigit(key) === undefined ? undefined : '1–9 open the Nth session')

/** Why `code` cannot be a chord's binding, if it cannot. */
export const chordProblem = (code: string): string | undefined => {
  const char = chordChar(code)

  if (char === undefined) return 'Use ⌘ with a letter or punctuation key'

  return reservedChords.includes(code) ? `⌘${char.toUpperCase()} belongs to the browser` : undefined
}

const problemOf = (action: ShortcutAction, binding: string) =>
  isChordAction(action)
    ? chordProblem(binding)
    : isGoAction(action)
      ? goKeyProblem(binding)
      : keyProblem(binding)

/** The defaults with the overrides that are valid; an invalid one (an old file) stays default. */
export const resolveKeymap = (overrides: KeymapOverrides): Keymap => {
  const keys: Record<KeyAction, string> = { ...defaultKeys }
  const go: Record<GoAction, string> = { ...defaultGoKeys }
  const chords: Record<ChordAction, string> = { ...defaultChords }

  for (const action of keyActions) {
    const key = overrides[action]

    if (key !== undefined && keyProblem(key) === undefined) keys[action] = key
  }

  for (const action of goActions) {
    const key = overrides[action]

    if (key !== undefined && goKeyProblem(key) === undefined) go[action] = key
  }

  for (const action of chordActions) {
    const code = overrides[action]

    if (code !== undefined && chordProblem(code) === undefined) chords[action] = code
  }

  return { keys, go, chords }
}

export const defaultKeymap: Keymap = resolveKeymap({})

/** `action`'s binding in `keymap`. */
export const bindingOf = (keymap: Keymap, action: ShortcutAction): string =>
  isChordAction(action)
    ? keymap.chords[action]
    : isGoAction(action)
      ? keymap.go[action]
      : keymap.keys[action]

/** The plain-key action `key` (an `event.key`) runs, if any. */
export const actionForKey = (keymap: Keymap, key: string): KeyAction | undefined =>
  keyActions.find(action => keymap.keys[action] === key)

/** The tab `key` (an `event.key`, after `go`) goes to, if any. */
export const actionForGoKey = (keymap: Keymap, key: string): GoAction | undefined =>
  goActions.find(action => keymap.go[action] === key)

export type ChordEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>

/** `⌘` + the key, or `Ctrl` + the key off the Mac (not both, not with `⌥`). */
const chordMatches = (event: ChordEvent, code: string): boolean => {
  const char = chordChar(code)
  const modifier = event.metaKey !== event.ctrlKey

  if (!modifier || event.altKey || char === undefined) return false

  // Shift changes a letter chord (`⌘⇧K` is not `⌘K`); punctuation may need it on some layouts
  // (Spanish types `/` with `⇧7`), so its character counts too.
  if (event.shiftKey && /[a-z]/.test(char)) return false

  return (event.code === code && !event.shiftKey) || event.key.toLowerCase() === char
}

/** The chord action `event` makes, if any. */
export const actionForChord = (keymap: Keymap, event: ChordEvent): ChordAction | undefined =>
  chordActions.find(action => chordMatches(event, keymap.chords[action]))

/** A chord as it reads: `⌘K`, `⌘/`, `⌘;`. */
const chordLabel = (code: string) => `⌘${(chordChar(code) ?? code).toUpperCase()}`

/** `action`'s binding in `keymap`, as it reads: `j`, `?`, `g a`, `⌘K`. */
export const shortcutLabel = (keymap: Keymap, action: ShortcutAction): string =>
  isChordAction(action)
    ? chordLabel(keymap.chords[action])
    : isGoAction(action)
      ? `${keymap.keys.go} ${keymap.go[action]}`
      : keymap.keys[action]

/** Bindings that must differ: plain keys among themselves, tab keys, chords. */
const groupOf = (action: ShortcutAction) =>
  isChordAction(action) ? 'chord' : isGoAction(action) ? 'go' : 'key'

const sameKind = (left: ShortcutAction, right: ShortcutAction) => groupOf(left) === groupOf(right)

/** Only what differs from the defaults (and every action once). */
const normalized = (keymap: Keymap): KeymapOverrides =>
  Object.fromEntries(
    allActions.flatMap(action => {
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

  const swapped = allActions.find(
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
