'use client'

import { isInstalledApp, isMac } from '@/app/installed-app'
import { useKeymap } from '@/app/use-settings'
import type { VltraScreen } from '@/domain/VltraHref'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { keyHints } from '@/domain/KeyHints'
import type { KeyHint } from '@/domain/KeyHints'
import { leaderLabel } from '@/domain/Keymap'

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

/** The tab's keys (desktop), opened with `?` or `⌘/`. */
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
