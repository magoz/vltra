// The dashboard's customizable shortcuts (Settings → Keyboard shortcuts): what each action is
// bound to, kept as the user's overrides of the defaults in the settings file, so every device
// gets them. Every action is the leader (`⌘G`, or `⌃G`; `Ctrl+G` off the Mac) then a key: the
// chat's composer has the focus nearly always (it takes it whenever a session opens), so a key on
// its own would type. The keys after the leader are read by the character they type (`event.key`:
// `j`, `?`); the chords by the physical key (`event.code`: `KeyG`), since Option and some layouts
// change the character. Escape, Enter, the arrows and `1`–`9` (the Nth session, after the leader)
// are fixed; `⌘1`–`⌘9` / `Ctrl+1`–`Ctrl+9` stay the browser's (its tabs). Pure.

import { Data } from 'effect'

/** Actions on the key after the leader (no modifiers; Shift only as part of the character). */
export const keyActions = [
  'down',
  'up',
  'done',
  'snooze',
  'new',
  'insert',
  'filter',
  'help',
  'goAgents',
  'goProjects',
  'goStats',
  'goSettings',
  'shorterRange',
  'longerRange'
] as const

export type KeyAction = (typeof keyActions)[number]

/** Actions on a `⌘` chord (`Ctrl` too), typing or not. */
export const chordActions = ['leader', 'launcher', 'helpChord'] as const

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
  goAgents: 'a',
  goProjects: 'p',
  goStats: 't',
  goSettings: ',',
  shorterRange: '[',
  longerRange: ']'
}

/** By `event.code`. */
export const defaultChords: Readonly<Record<ChordAction, string>> = {
  leader: 'KeyG',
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
  goAgents: 'Agents tab',
  goProjects: 'Projects tab',
  goStats: 'Stats tab',
  goSettings: 'Settings tab',
  shorterRange: 'Shorter range (Stats)',
  longerRange: 'Longer range (Stats)',
  leader: 'Leader: then a key above',
  launcher: 'New session',
  helpChord: 'Shortcuts'
}

/** The user's bindings that differ from the defaults, as the settings file keeps them. */
export type KeymapOverrides = { readonly [Action in ShortcutAction]?: string }

/** Every action's binding: the keys after the leader by character, chords by physical key. */
export type Keymap = {
  readonly keys: Readonly<Record<KeyAction, string>>
  readonly chords: Readonly<Record<ChordAction, string>>
}

export const isKeyAction = (action: string): action is KeyAction =>
  keyActions.some(known => known === action)

export const isChordAction = (action: string): action is ChordAction =>
  chordActions.some(known => known === action)

const allActions: ReadonlyArray<ShortcutAction> = [...keyActions, ...chordActions]

/** `1`–`9`, which open the Nth session (after the leader). */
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

/** Why `key` cannot follow the leader, if it cannot: one visible character, not `1`–`9`. */
export const keyProblem = (key: string): string | undefined =>
  Array.from(key).length !== 1 || key.trim() === ''
    ? 'Press a single key'
    : sessionDigit(key) === undefined
      ? undefined
      : '1–9 open the Nth session'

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

/** The action `key` (an `event.key`, after the leader) runs, if any. */
export const actionForKey = (keymap: Keymap, key: string): KeyAction | undefined =>
  keyActions.find(action => keymap.keys[action] === key)

export type ChordEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>

/** `⌘` + the key or `Ctrl` + the key (not both, not with `⌥`). */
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

/** A chord as it reads: `⌘K`, `⌘/`, `⌘G`. */
const chordLabel = (code: string) => `⌘${(chordChar(code) ?? code).toUpperCase()}`

/** `action`'s own binding, as it reads: `j`, `?` (after the leader), `⌘K`, `⌘G`. */
export const shortcutLabel = (keymap: Keymap, action: ShortcutAction): string =>
  isChordAction(action) ? chordLabel(keymap.chords[action]) : keymap.keys[action]

/** The leader, as it reads: `⌘G`. */
export const leaderLabel = (keymap: Keymap): string => chordLabel(keymap.chords.leader)

/** How to press `action`, as hints show it: `⌘G h`, `⌘K`. */
export const pressLabel = (keymap: Keymap, action: ShortcutAction): string =>
  isChordAction(action)
    ? shortcutLabel(keymap, action)
    : `${leaderLabel(keymap)} ${keymap.keys[action]}`

/** Keys after the leader clash among themselves, chords among themselves. */
const sameKind = (left: ShortcutAction, right: ShortcutAction) =>
  isChordAction(left) === isChordAction(right)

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
