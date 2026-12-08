import { shortcutLabel } from './Keymap.ts'
import type { Keymap, ShortcutAction } from './Keymap.ts'
import type { VltraScreen } from './VltraHref.ts'

// What the shortcuts dialog lists (`?`, `⌘/`) on each tab: the user's keys. Pure, so both clients
// list the same.

export type KeyHint = { readonly keys: string; readonly label: string }

/** A tab's keys (on their own, or after the leader while typing), and the others. */
export type KeyHints = {
  readonly keys: ReadonlyArray<KeyHint>
  readonly also: ReadonlyArray<KeyHint>
}

/**
 * Each tab's keys (`agents-tab.tsx`, `projects-tab.tsx`, `stats-page.tsx`), plus the shell's:
 * `new` (the launcher), the tabs, `1`–`9` (Agents' Nth session) and `help` (this list), on their
 * own or after the leader while typing; then `Escape` (close the session), the launcher's and
 * this list's chords and OpenCode's own palette in the chat (`⌘P`). The user's keys (`keymap`); Enter, Escape, the
 * arrows and `1`–`9` are fixed.
 */
export const keyHints = (screen: VltraScreen, keymap: Keymap): KeyHints => {
  const key = (...actions: ReadonlyArray<ShortcutAction>) =>
    actions.map(action => shortcutLabel(keymap, action)).join(' ')

  const shell = [
    { keys: key('new'), label: 'new session' },
    { keys: '1–9', label: 'Nth session (Agents)' },
    { keys: key('goAgents', 'goProjects', 'goStats', 'goSettings'), label: 'tabs' },
    { keys: key('help'), label: 'shortcuts' }
  ]

  const chords = [
    { keys: key('launcher'), label: 'new session' },
    { keys: key('helpChord'), label: 'shortcuts' }
  ]

  const close = { keys: 'esc', label: 'close the session' }
  const insert = { keys: key('insert'), label: 'type in the chat' }
  const palette = { keys: '⌘P', label: "OpenCode's palette (in the chat)" }

  const scroll = {
    keys: key('scrollUp', 'scrollDown', 'scrollEnd'),
    label: 'scroll the chat, latest'
  }

  switch (screen) {
    case 'agents':
      return {
        keys: [
          { keys: key('down', 'up'), label: 'move' },
          { keys: key('done'), label: 'done' },
          { keys: key('snooze'), label: 'snooze' },
          { keys: key('filter'), label: 'filter' },
          insert,
          scroll,
          ...shell
        ],
        also: [
          { keys: '↵', label: 'open, or fold a section' },
          { keys: '↓ ↑', label: 'move' },
          close,
          ...chords,
          palette
        ]
      }
    case 'projects':
      return {
        keys: [
          { keys: key('down', 'up'), label: 'project' },
          { keys: key('filter'), label: 'find a project' },
          insert,
          scroll,
          ...shell
        ],
        also: [
          { keys: '↓ ↑', label: 'project' },
          { keys: '↵', label: 'its sessions in Agents' },
          close,
          ...chords,
          palette
        ]
      }
    case 'stats':
      return {
        keys: [
          { keys: key('shorterRange', 'longerRange'), label: 'shorter / longer range' },
          { keys: key('filter'), label: 'filter' },
          ...shell
        ],
        also: [close, ...chords]
      }
    case 'settings':
      return { keys: shell, also: chords }
  }
}
