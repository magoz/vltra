import { actionForChord } from '@/lib/data/vltra/keymap'
import type { Keymap } from '@/lib/data/vltra/keymap'

// Vltra's `⌘` chords (`Ctrl` off the Mac), the only keys it takes while you type, in the OpenCode
// chat too: the leader (`⌘;`: the next key acts as if you were not typing, `leader-keys.ts`), the
// launcher (`⌘K`) and the shortcuts (`⌘/`), each the user's (`keymap.ts`). Everything else is a
// plain key, or the leader then one. `⌘1`–`⌘9` / `Ctrl+1`–`Ctrl+9` stay the browser's (its tabs),
// as web apps leave them.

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

/** `⌘;` by default (`Ctrl+;` off the Mac): the next key acts as if you were not typing. */
export const isLeaderKey = (event: ShellKeyEvent, keymap: Keymap): boolean =>
  actionForChord(keymap, event) === 'leader'
