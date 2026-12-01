'use client'

import { useKeymap } from '@/app/use-settings'
import type { VltraScreen } from '@/app/vltra-href'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { shortcutLabel } from '@/lib/data/vltra/keymap'
import type { Keymap, ShortcutAction } from '@/lib/data/vltra/keymap'

type KeyHint = { readonly keys: string; readonly label: string }

/**
 * Each tab's keys (`agents-tab.tsx`, `projects-grid.tsx`, `stats-page.tsx`), plus the shell's:
 * `new` (the launcher, also its chord), `g` then a tab, `1`–`9` (Agents' Nth session), the leader
 * (the next key as if not typing), `Escape` (close the session) and `help` (this list), plus
 * OpenCode's own palette in the chat (`⌘P`). The user's keys (`keymap`); Enter, Escape, the
 * arrows and `1`–`9` are fixed.
 */
export const keyHints = (screen: VltraScreen, keymap: Keymap): ReadonlyArray<KeyHint> => {
  const key = (...actions: ReadonlyArray<ShortcutAction>) =>
    actions.map(action => shortcutLabel(keymap, action)).join(' ')

  const tabs = { keys: key('goAgents', 'goProjects', 'goStats', 'goSettings'), label: 'tabs' }
  const nth = { keys: '1–9', label: 'Nth session (Agents)' }
  const create = { keys: key('new', 'launcher'), label: 'new' }
  const leader = { keys: key('leader'), label: 'then a key, while typing' }
  const help = { keys: key('help', 'helpChord'), label: 'shortcuts' }

  const chat = [
    { keys: key('insert'), label: 'type in the chat' },
    { keys: 'esc', label: 'close the session' },
    { keys: '⌘P', label: "OpenCode's palette (in the chat)" }
  ]

  switch (screen) {
    case 'agents':
      return [
        { keys: key('down', 'up'), label: 'move' },
        { keys: '↵', label: 'open, or fold a section' },
        { keys: key('done'), label: 'done' },
        { keys: key('snooze'), label: 'snooze' },
        create,
        { keys: key('filter'), label: 'filter' },
        nth,
        tabs,
        ...chat,
        leader,
        help
      ]
    case 'projects':
      return [
        { keys: '← → ↑ ↓', label: 'card' },
        { keys: key('down', 'up'), label: 'session' },
        { keys: '↵', label: 'open' },
        create,
        nth,
        tabs,
        ...chat,
        leader,
        help
      ]
    case 'stats':
      return [
        { keys: key('shorterRange', 'longerRange'), label: 'shorter / longer range' },
        { keys: key('filter'), label: 'filter' },
        create,
        nth,
        tabs,
        { keys: 'esc', label: 'close the session' },
        leader,
        help
      ]
    case 'settings':
      return [create, nth, tabs, leader, help]
  }
}

const tabNames: Readonly<Record<VltraScreen, string>> = {
  agents: 'Agents',
  projects: 'Projects',
  stats: 'Stats',
  settings: 'Settings'
}

/** The tab's keys (desktop), opened with `?` or the header's `?`; `Escape` closes it. */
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[12vh] left-1/2 w-[22rem] -translate-x-1/2 gap-3 p-4">
        <DialogTitle>Keys · {tabNames[screen]}</DialogTitle>
        <dl
          aria-label="Keyboard shortcuts"
          className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-xs"
        >
          {keyHints(screen, keymap).map(hint => (
            <div key={hint.keys} className="contents">
              <dt>
                <kbd className="font-mono">{hint.keys}</kbd>
              </dt>
              <dd className="text-muted-foreground">{hint.label}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}
