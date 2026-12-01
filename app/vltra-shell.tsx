'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { CommandKey, commandKey, inDialog, isHelpKey, isLauncherKey } from '@/app/command-keys'
import { useVltraActions } from '@/app/vltra-actions'
import { VltraProvider } from '@/app/vltra-context'
import type { VltraNav, SessionSelection } from '@/app/vltra-context'
import { BottomTabs, ConnectionLine, VltraHeader } from '@/app/vltra-header'
import { LauncherProvider } from '@/app/launcher-context'
import type { Launcher, LauncherRequest } from '@/app/launcher-context'
import { LauncherDialog } from '@/app/launcher-dialog'
import { ShortcutsDialog } from '@/app/shortcuts-dialog'
import type { StreamStatus } from '@/app/use-vltra-live'
import { HandledProvider, useHandledFlow } from '@/app/use-handled'
import { SnoozeProvider } from '@/app/snooze-dialog'
import { useKeys } from '@/app/use-keys'
import { useKeymap } from '@/app/use-settings'
import { useLauncherList } from '@/app/use-launcher-list'
import { useOpenFromNotification, usePushRefresh } from '@/app/use-push'
import { useUsage } from '@/app/use-usage'
import { needsYouList, withOverrides } from '@/lib/data/vltra/board'
import type { LiveVltra } from '@/lib/data/vltra/board'
import { countRows } from '@/lib/data/vltra/state'
import type { Launch } from '@/lib/data/vltra/types'

/** A launch started from this page, opened once ready unless the user moved on meanwhile. */
type AwaitedLaunch = {
  readonly id: string
  readonly seen: boolean
  /** Where the user was when it started: any change means they moved on. */
  readonly selected: string | undefined
  readonly screen: VltraNav['screen']
}

/**
 * Opens a launch's session when it becomes ready, if the user is still where they started it and
 * has not opened anything else since; otherwise it stays listed to click.
 */
function useLaunchAutoOpen(
  launches: ReadonlyArray<Launch>,
  selection: SessionSelection,
  nav: VltraNav,
  onReady: () => void
) {
  const awaited = useRef<AwaitedLaunch>(undefined)

  useEffect(() => {
    const target = awaited.current

    if (target === undefined) return

    if (selection.selected !== target.selected || nav.screen !== target.screen) {
      awaited.current = undefined

      return
    }

    const launch = launches.find(item => item.id === target.id)

    if (launch === undefined) {
      // Dismissed or expired after it showed up: nothing to wait for.
      if (target.seen) awaited.current = undefined

      return
    }

    awaited.current = { ...target, seen: true }

    if (launch.status === 'failed') {
      awaited.current = undefined
    } else if (launch.status === 'ready' && launch.sessionID !== undefined) {
      awaited.current = undefined
      nav.openSession(launch.sessionID)
      onReady()
    }
  }, [launches, selection.selected, nav, onReady])

  return useCallback(
    (id: string) => {
      awaited.current = { id, seen: false, selected: selection.selected, screen: nav.screen }
    },
    [selection.selected, nav.screen]
  )
}

/**
 * `⌘K` opens the launcher (`isLauncherKey`) and `⌘/` the tab's keys (`isHelpKey`), or the chords
 * the user picked, from anywhere (in the OpenCode chat too: `forwardChatKeys`).
 */
function useShellShortcuts(launcher: () => void, help: () => void) {
  const keymap = useKeymap()
  const latest = useRef({ launcher, help, keymap })

  useEffect(() => {
    latest.current = { launcher, help, keymap }
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const run = isLauncherKey(event, latest.current.keymap)
        ? latest.current.launcher
        : isHelpKey(event, latest.current.keymap)
          ? latest.current.help
          : undefined

      if (run === undefined) return

      event.preventDefault()
      run()
    }

    document.addEventListener('keydown', onKey)

    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/**
 * Vltra's `⌘` chords (`commandKey`) from anywhere, in the OpenCode chat too (`forwardChatKeys`),
 * even while typing; not in a dialog. Always taken, so the browser never acts instead (switching
 * tabs, `⌘D`'s bookmark); `⌘D` itself is the open session panel's (`useDoneKey`), `⌘I` the
 * chat's (`useInsertKeys`).
 */
function useCommandKeys(run: (chord: CommandKey) => void) {
  const keymap = useKeymap()
  const latest = useRef({ run, keymap })

  useEffect(() => {
    latest.current = { run, keymap }
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const chord = commandKey(event, latest.current.keymap)

      if (chord === undefined || inDialog(event)) return

      event.preventDefault()
      latest.current.run(chord)
    }

    document.addEventListener('keydown', onKey)

    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/**
 * Around the tab showing (DESIGN.md "Clients" → Web): the tabs (Agents | Projects | Stats | Settings;
 * in the desktop header with the count line, key hint and connection, or the phone's bottom tab
 * bar, whose only other chrome is a reconnecting line when the link is down) and Handled / Undo /
 * Reopen. Each tab shows the open session (`?session=`) itself: Agents' pane, the split of
 * Projects and Stats (`SessionSplit`). Keys: `1`–`4` the tabs, `Escape` closes the
 * session, `n` / `⌘K` open the launcher (its palette, its list for the Projects cards, and the
 * auto-open of a launch started here).
 */
export function VltraShell({
  live,
  stream,
  now,
  selection,
  nav,
  children
}: {
  readonly live: LiveVltra
  readonly stream: StreamStatus
  readonly now: number
  readonly selection: SessionSelection
  readonly nav: VltraNav
  readonly children: ReactNode
}) {
  const actions = useVltraActions()
  const flow = useHandledFlow(actions, live.rows)
  const view = useMemo(() => withOverrides(live, flow.overrides), [live, flow.overrides])
  const counts = useMemo(() => countRows(Array.from(view.rows.values()), now), [view, now])
  const vltra = useMemo(() => ({ view, now, selection, nav }), [view, now, selection, nav])
  const { selected } = selection
  const { screen } = nav
  const launcherList = useLauncherList()
  const usage = useUsage()
  const [launcherOpen, setLauncherOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [request, setRequest] = useState<LauncherRequest>({ step: 'pick' })
  const { reload } = launcherList

  const openLauncher = useCallback(
    (next: LauncherRequest = { step: 'pick' }) => {
      setRequest(next)
      setLauncherOpen(true)
      reload()
    },
    [reload]
  )

  const launcher: Launcher = useMemo(
    () => ({ list: launcherList.list, open: openLauncher, reload }),
    [launcherList.list, openLauncher, reload]
  )

  const awaitLaunch = useLaunchAutoOpen(live.launches, selection, nav, reload)

  usePushRefresh()
  useOpenFromNotification()
  useShellShortcuts(openLauncher, () => setShortcutsOpen(true))

  useCommandKeys(
    CommandKey.$match({
      Tab: ({ screen: target }) => nav.show(target),
      Session: ({ index }) => {
        // Agents' list as it shows: filtered there; from another tab, Agents opens unfiltered.
        const item = needsYouList(view, now, screen === 'agents' ? nav.project : undefined)[index]

        if (item === undefined) return

        if (screen === 'agents') {
          selection.select(item.row.id)
        } else {
          nav.openSession(item.row.id)
        }
      },
      Done: () => undefined,
      Insert: () => undefined
    })
  )

  useKeys({
    new: () => openLauncher(),
    help: () => setShortcutsOpen(true),
    tabAgents: screen === 'agents' ? undefined : () => nav.show('agents'),
    tabProjects: screen === 'projects' ? undefined : () => nav.show('projects'),
    tabStats: screen === 'stats' ? undefined : () => nav.show('stats'),
    tabSettings: screen === 'settings' ? undefined : () => nav.show('settings'),
    Escape: selected === undefined ? undefined : selection.close
  })

  return (
    <VltraProvider vltra={vltra}>
      <LauncherProvider launcher={launcher}>
        <HandledProvider flow={flow}>
          <SnoozeProvider>
            <div className="flex min-h-dvh flex-col font-mono text-sm lg:h-dvh">
              <VltraHeader
                screen={screen}
                counts={counts}
                stream={stream}
                connection={live.connection}
                usage={usage}
                now={now}
                onNew={() => openLauncher()}
                onShortcuts={() => setShortcutsOpen(true)}
              />
              <ConnectionLine stream={stream} connection={live.connection} />
              <main className="flex min-h-0 flex-1 flex-col max-lg:pb-14">{children}</main>
              <BottomTabs screen={screen} onNew={() => openLauncher()} />
              <LauncherDialog
                open={launcherOpen}
                request={request}
                list={launcherList.list}
                onOpenChange={setLauncherOpen}
                onLaunched={(id, branch) => {
                  awaitLaunch(id)
                  toast(`Provisioning ${branch}…`)
                }}
              />
              <ShortcutsDialog
                screen={screen}
                open={shortcutsOpen}
                onOpenChange={setShortcutsOpen}
              />
            </div>
          </SnoozeProvider>
        </HandledProvider>
      </LauncherProvider>
    </VltraProvider>
  )
}
