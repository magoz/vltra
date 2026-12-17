// The dashboard's customizable shortcuts (Settings → Keyboard shortcuts): what each action is
// bound to, kept as the user's overrides of the defaults in the settings file, so every device
// gets them. Each action is a key, on its own when you are not typing; while you type (the chat,
// a field) the leader (`⌘G`, or `⌃G`; `Ctrl+G` off the Mac) comes first. Keys are read by the
// character they type (`event.key`: `j`, `?`); the chords by the physical key (`event.code`:
// `KeyG`), since Option and some layouts change the character. Escape, Enter, the arrows and
// `1`–`9` (the Nth session) are fixed; `⌘1`–`⌘9` / `Ctrl+1`–`Ctrl+9` stay the browser's (its
// tabs). Pure.

import { Data, Schema } from 'effect'

/** Actions on a key (no modifiers; Shift only as part of the character, like `?`). */
export const keyActions = [
  'down',
  'up',
  'done',
  'snooze',
  'new',
  'insert',
  'scrollUp',
  'scrollDown',
  'scrollEnd',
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
  done: 'e',
  snooze: 's',
  new: 'c',
  insert: 'i',
  scrollUp: 'u',
  scrollDown: 'd',
  scrollEnd: 'G',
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
  scrollUp: 'Scroll the chat up',
  scrollDown: 'Scroll the chat down',
  scrollEnd: 'Scroll the chat to the latest',
  filter: 'Project filter',
  help: 'Shortcuts',
  goAgents: 'Agents tab',
  goProjects: 'Projects tab',
  goStats: 'Stats tab',
  goSettings: 'Settings tab',
  shorterRange: 'Shorter range (Stats)',
  longerRange: 'Longer range (Stats)',
  leader: 'Leader: a key above, while typing',
  launcher: 'New session',
  helpChord: 'Shortcuts'
}

/** The user's bindings that differ from the defaults, as the settings file keeps them. */
export type KeymapOverrides = { readonly [Action in ShortcutAction]?: string }

/** Every action's binding: keys by character, chords by physical key. */
export type Keymap = {
  readonly keys: Readonly<Record<KeyAction, string>>
  readonly chords: Readonly<Record<ChordAction, string>>
}

/** How long the leader waits for its key (OpenCode's and GitHub's 1.5 s). */
export const leaderTimeout = 1500

/** Both the shell and the frame replay use the host document's time origin. */
export const leaderWaits = (leaderAt: number | null, timeStamp: number) =>
  leaderAt !== null && timeStamp >= leaderAt && timeStamp - leaderAt < leaderTimeout

/** A resolved keymap as data (a prop, a mount's args). */
export const KeymapSchema = Schema.Struct({
  keys: Schema.Record(Schema.Literals(keyActions), Schema.String),
  chords: Schema.Record(Schema.Literals(chordActions), Schema.String)
})

export const isKeyAction = (action: string): action is KeyAction =>
  keyActions.some(known => known === action)

export const isChordAction = (action: string): action is ChordAction =>
  chordActions.some(known => known === action)

const allActions: ReadonlyArray<ShortcutAction> = [...keyActions, ...chordActions]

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

/** Why `key` cannot be an action's, if it cannot: one visible character, not `1`–`9`. */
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

/** The action `key` (an `event.key`) runs, if any. */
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

/**
 * In the installed app (no browser tabs there), `⌘` or `⌃` + a key does what the leader then the
 * key does, typing or not: an action's key or `1`–`9`. `mac`: there `⌃` is free, so it takes every
 * key, while `⌘` (`Ctrl` elsewhere), the editing modifier, leaves the browser's and the editor's
 * (`reservedChords`: `⌘A`, `⌘C`, `⌘P`…). Vltra's own chords (the leader, `⌘K`, `⌘/`) keep theirs.
 */
export const isAppChord = (keymap: Keymap, event: ChordEvent, mac: boolean): boolean => {
  if (event.metaKey === event.ctrlKey || event.altKey) return false

  if (actionForChord(keymap, event) !== undefined) return false

  if (actionForKey(keymap, event.key) === undefined && sessionDigit(event.key) === undefined) {
    return false
  }

  const editing = event.metaKey || !mac

  return !editing || !reservedChords.includes(event.code)
}

/** A chord as it reads: `⌘K`, `⌘/`, `⌘G`. */
const chordLabel = (code: string) => `⌘${(chordChar(code) ?? code).toUpperCase()}`

/** `action`'s binding, as it reads: `j`, `?`, `⌘K`, `⌘G`. */
export const shortcutLabel = (keymap: Keymap, action: ShortcutAction): string =>
  isChordAction(action) ? chordLabel(keymap.chords[action]) : keymap.keys[action]

/** The leader, as it reads: `⌘G`. */
export const leaderLabel = (keymap: Keymap): string => chordLabel(keymap.chords.leader)

/** Keys clash among themselves, chords among themselves. */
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
