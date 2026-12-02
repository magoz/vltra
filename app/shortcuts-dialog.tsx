'use client'

import { isInstalledApp, isMac } from '@/app/installed-app'
import { useKeymap } from '@/app/use-settings'
import type { VltraScreen } from '@/app/vltra-href'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { leaderLabel, shortcutLabel } from '@/lib/data/vltra/keymap'
import type { Keymap, ShortcutAction } from '@/lib/data/vltra/keymap'

type KeyHint = { readonly keys: string; readonly label: string }

/** A tab's keys (on their own, or after the leader while typing), and the others. */
type KeyHints = {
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

const tabNames: Readonly<Record<VltraScreen, string>> = {
  agents: 'Agents',
  projects: 'Projects',
  stats: 'Stats',
  settings: 'Settings'
}

function HintList({
  label,
  hints
}: {
  readonly label: string
  readonly hints: ReadonlyArray<KeyHint>
}) {
  return (
    <dl aria-label={label} className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-xs">
      {hints.map(hint => (
        <div key={`${hint.keys} ${hint.label}`} className="contents">
          <dt>
            <kbd className="font-mono">{hint.keys}</kbd>
          </dt>
          <dd className="text-muted-foreground">{hint.label}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The tab's keys (desktop), opened with `?`, `⌘/` or the header's `?`. */
export function ShortcutsDialog({
  screen,
  open,
  onOpenChange
}: {
  readonly screen: VltraScreen
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}) {
  const keymap = useKeymap()
  const hints = keyHints(screen, keymap)
  // Read once open, in the browser: the installed app's chords (`isAppChord`).
  const installed = open && isInstalledApp()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[12vh] left-1/2 w-[22rem] -translate-x-1/2 gap-3 p-4">
        <DialogTitle>Keys · {tabNames[screen]}</DialogTitle>
        <p className="text-muted-foreground text-xs">
          While typing, <kbd className="text-foreground font-mono">{leaderLabel(keymap)}</kbd> first
          {installed ? (
            <>
              , or hold{' '}
              <kbd className="text-foreground font-mono">{isMac() ? '⌘ or ⌃' : 'Ctrl'}</kbd> with
              the key (the app)
            </>
          ) : null}
        </p>
        <HintList label="Keys" hints={hints.keys} />
        <h3 className="text-muted-foreground border-t pt-3 text-xs">Also</h3>
        <HintList label="Also" hints={hints.also} />
      </DialogContent>
    </Dialog>
  )
}
