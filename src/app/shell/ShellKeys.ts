import {
  actionForChord,
  actionForKey,
  isAppChord,
  leaderTimeout,
  sessionDigit
} from '#domain/Keymap'
import type { ChordEvent, Keymap } from '#domain/Keymap'
import type { VltraScreen } from '#domain/VltraHref'
import { canMarkDone } from '#domain/SessionState'
import { ShellMessage } from './ShellModel.ts'
import type { ShellKey } from './ShellModel.ts'
import type { ShellState } from './ShellState.ts'

// The dashboard's keys (desktop; the Next app's `use-keys.ts`, `leader-keys.ts`,
// `command-keys.ts`), each the user's (`#domain/Keymap`): what a key on the page means, or
// nothing (its default stays). Pure: the shell's two document listeners call it, the bubble one
// for the keys as pressed, the capture one for the leader and what it hands Vltra.

/** A key as the document hears it (`HtmlSubscription.onDocument`'s payload). */
export type KeyPress = {
  readonly key: string
  readonly code: string
  readonly shift: boolean
  readonly ctrl: boolean
  readonly meta: boolean
  readonly alt: boolean
  readonly editable: boolean
  readonly defaultPrevented: boolean
  readonly modal: boolean
  readonly timeStamp: number
}

/** Where the keys are pressed. */
export type KeyContext = {
  readonly keymap: Keymap
  readonly state: ShellState
  readonly screen: VltraScreen
  /** The installed app's window: `⌘` / `⌃` + a key is the leader then the key. */
  readonly installed: boolean
  readonly mac: boolean
  /** When the leader was pressed, if it waits. */
  readonly leaderAt: number | null
  /** The keyboard's focus is on a link or a button, which Enter activates. */
  readonly controlFocused: boolean
  /** The phone's layout: Projects' list keys are the desktop's. */
  readonly phone: boolean
}

const fixedKeys = new Map<string, ShellKey>([
  ['ArrowDown', 'down'],
  ['ArrowUp', 'up'],
  ['Enter', 'enter'],
  ['Escape', 'escape']
])

const tabKeys = new Map<ShellKey, VltraScreen>([
  ['goAgents', 'agents'],
  ['goProjects', 'projects'],
  ['goStats', 'stats'],
  ['goSettings', 'settings']
])

const modifierKeys: ReadonlyArray<string> = ['Shift', 'Meta', 'Control', 'Alt', 'CapsLock']

const chordEvent = (press: KeyPress): ChordEvent => ({
  key: press.key,
  code: press.code,
  metaKey: press.meta,
  ctrlKey: press.ctrl,
  altKey: press.alt,
  shiftKey: press.shift
})

const rowAtCursor = (state: ShellState) =>
  state.focused?.kind === 'row' ? state.focused.item.row : undefined

/** The cursor's row, else the open session's: `e` marks it done when finished. */
export const doneTarget = (state: ShellState) =>
  [rowAtCursor(state), state.selectedRow].find(row => row !== undefined && canMarkDone(row))

/** The same for `s`: a finished one to snooze. */
export const snoozeTarget = (state: ShellState) =>
  [rowAtCursor(state), state.selectedRow].find(row => row?.state === 'finished')

/** Whether `key` does something here (an unbound key keeps its default). */
const applies = (context: KeyContext, key: ShellKey): boolean => {
  const { state, screen } = context
  const agents = screen === 'agents'
  // Projects' list (desktop): its rows, its search, the page's Agents.
  const projects = screen === 'projects' && !context.phone && state.projects !== undefined
  const stats = screen === 'stats'
  // The chat docks beside Projects' page and Stats.
  const split = agents || screen === 'projects' || stats

  switch (key) {
    case 'down':
    case 'up':
      return agents || projects
    case 'filter':
      return agents || projects || stats
    case 'shorterRange':
    case 'longerRange':
      return stats
    case 'enter':
      return agents
        ? state.focused !== undefined
        : projects && state.projects?.shown?.filed === true
    case 'escape':
      return state.selected !== undefined
    case 'done':
      return split && doneTarget(state) !== undefined
    case 'snooze':
      return agents && snoozeTarget(state) !== undefined
    // The chat shows beside Agents, Projects and Stats.
    case 'insert':
    case 'scrollUp':
    case 'scrollDown':
    case 'scrollEnd':
      return split && state.selected !== undefined
    case 'help':
    case 'new':
      return true
    case 'goAgents':
    case 'goProjects':
    case 'goStats':
    case 'goSettings':
      return tabKeys.get(key) !== screen
  }
}

/**
 * What a key means: an action's (the user's key, or Enter, Escape, the arrows) or `1`–`9`. While
 * typing only Escape does, unless `claimed` (the leader's key, the installed app's chord).
 */
export const keyMessage = (
  context: KeyContext,
  press: KeyPress,
  claimed: boolean
): ShellMessage | undefined => {
  const action = fixedKeys.get(press.key) ?? actionForKey(context.keymap, press.key)

  if (!claimed && press.editable && action !== 'escape') return undefined

  // Enter on a focused link or button activates it (the leader's Enter is Vltra's).
  if (!claimed && action === 'enter' && context.controlFocused) return undefined

  if (action !== undefined) {
    return applies(context, action) ? ShellMessage.PressedKey({ key: action }) : undefined
  }

  const digit = sessionDigit(press.key)

  return digit === undefined ? undefined : ShellMessage.PressedSessionKey({ index: digit })
}

/**
 * The bubble listener: the launcher's and the shortcuts' chords (`⌘K`, `⌘/`, typing or not, in a
 * dialog too), then the keys on their own: none with a modifier, already handled, or in a dialog.
 */
export const pressedKeyMessage = (
  context: KeyContext,
  press: KeyPress
): ShellMessage | undefined => {
  if (press.defaultPrevented) return undefined

  const chord = actionForChord(context.keymap, chordEvent(press))

  if (chord === 'launcher') return ShellMessage.PressedKey({ key: 'new' })

  if (chord === 'helpChord') return ShellMessage.PressedKey({ key: 'help' })

  if (press.modal || press.ctrl || press.meta || press.alt) return undefined

  return keyMessage(context, press, false)
}

/** Whether the leader still waits for its key at `timeStamp`. */
export const leaderWaits = (leaderAt: number | null, timeStamp: number) =>
  leaderAt !== null && timeStamp >= leaderAt && timeStamp - leaderAt < leaderTimeout

/**
 * The capture listener, ahead of every element: the leader (`⌘G`: the next key is Vltra's,
 * wherever you are), the key after it (run as if not typing, and never typed: one that means
 * nothing ends the leader; Escape cancels), and in the installed app `⌘` / `⌃` + a key, which is
 * the leader then the key. Not in a dialog, which owns the keyboard.
 */
export const capturedKeyMessage = (
  context: KeyContext,
  press: KeyPress
): ShellMessage | undefined => {
  if (press.defaultPrevented || press.modal) return undefined

  const chord = chordEvent(press)

  if (actionForChord(context.keymap, chord) === 'leader') {
    return ShellMessage.PressedLeader({ at: press.timeStamp })
  }

  if (context.installed && isAppChord(context.keymap, chord, context.mac)) {
    return keyMessage(context, press, true) ?? ShellMessage.EndedLeader()
  }

  if (!leaderWaits(context.leaderAt, press.timeStamp) || modifierKeys.includes(press.key)) {
    return undefined
  }

  if (press.key === 'Escape') return ShellMessage.EndedLeader()

  return keyMessage(context, press, true) ?? ShellMessage.EndedLeader()
}
