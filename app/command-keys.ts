import { Data } from 'effect'
import { actionForChord } from '@/lib/data/vltra/keymap'
import type { ChordEvent, Keymap } from '@/lib/data/vltra/keymap'

/**
 * Vltra's chords: `⌘⌥1`–`⌘⌥9` (`Ctrl+Alt` off the Mac) the Nth session of Agents' list (fixed),
 * `⌘D` the open session done and `⌘I` into the chat's composer (the user's, `keymap.ts`). They
 * work everywhere but dialogs, in the OpenCode chat too, even while typing. `⌘1`–`⌘9` /
 * `Ctrl+1`–`Ctrl+9` stay the browser's (its tabs), as Docs and Notion leave them: `⌘⌥` + a digit
 * is the chord web apps use.
 */
export type CommandKey = Data.TaggedEnum<{
  Session: { readonly index: number }
  Done: Record<never, never>
  Insert: Record<never, never>
}>

export const CommandKey = Data.taggedEnum<CommandKey>()

const sessionDigit = (code: string): CommandKey | undefined => {
  const digit = /^Digit([1-9])$/.exec(code)?.[1]

  return digit === undefined ? undefined : CommandKey.Session({ index: Number(digit) - 1 })
}

/**
 * The chord a key press makes, if any. Read by `code`, the physical key: with Option, `key` is the
 * layout's character (`¡`, `|`, `@`…). `⌘⌥` + a digit (or `Ctrl+Alt` + a digit, off the Mac) the
 * sessions; `⌘` alone for Done and Insert, on the user's keys (`keymap`). `⌘⇧3`–`⌘⇧5` are macOS
 * screenshots, so Shift chords stay out.
 */
export const commandKey = (event: ChordEvent, keymap: Keymap): CommandKey | undefined => {
  if (event.shiftKey) return undefined

  if (event.ctrlKey && !event.metaKey) return event.altKey ? sessionDigit(event.code) : undefined

  if (!event.metaKey || event.ctrlKey) return undefined

  if (event.altKey) return sessionDigit(event.code)

  const action = actionForChord(keymap, event)

  if (action === 'doneChord') return CommandKey.Done()

  return action === 'insertChord' ? CommandKey.Insert() : undefined
}

/** A key pressed in a dialog (the launcher, a confirmation), which owns the keyboard. */
export const inDialog = (event: Pick<KeyboardEvent, 'target'>): boolean =>
  event.target instanceof Element &&
  event.target.closest('[role="dialog"], [role="alertdialog"]') !== null

type ShellKeyEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>

/**
 * `⌘K` by default (`Ctrl+K` off the Mac) opens the launcher, from anywhere, in the chat too.
 * Taking it from the chat costs OpenCode nothing: on a session page its palette keys (`⌘K`, `⌘⇧P`)
 * only run its "open file" command, the same dialog as `⌘P`, which stays OpenCode's (v2.0.20
 * `session/composer/region.tsx`, `use-session-commands.tsx`).
 */
export const isLauncherKey = (event: ShellKeyEvent, keymap: Keymap): boolean =>
  actionForChord(keymap, event) === 'launcher'

/**
 * `⌘/` by default (`Ctrl+/` off the Mac) opens the tab's keys, like `?`, but also while typing in
 * the chat (Slack's and Discord's key for it; OpenCode binds none). Either the physical key
 * (`code`) or whatever key types its character on this layout (`key`; Spanish `/`: `⇧7`).
 */
export const isHelpKey = (event: ShellKeyEvent, keymap: Keymap): boolean =>
  actionForChord(keymap, event) === 'helpChord'
