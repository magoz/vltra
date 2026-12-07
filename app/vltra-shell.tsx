'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { isHelpKey, isLauncherKey } from '@/app/command-keys'
import { trackInput } from '@/app/keyboard-focus'
import { useLeaderKeys } from '@/app/leader-keys'
import { useVltraActions } from '@/app/vltra-actions'
import { VltraProvider } from '@/app/vltra-context'
import type { VltraNav, SessionSelection } from '@/app/vltra-context'
import { BottomTabs, ConnectionLine, VltraHeader } from '@/app/vltra-header'
import { needYouCount } from '@/domain/CountLine'
import { LauncherProvider } from '@/app/launcher-context'
import type { Launcher, LauncherRequest } from '@/app/launcher-context'
import { LauncherDialog } from '@/app/launcher-dialog'
import { ShortcutsDialog } from '@/app/shortcuts-dialog'
import type { StreamStatus } from '@/domain/LinkStatus'
import { HandledProvider, useHandledFlow } from '@/app/use-handled'
import { SnoozeProvider } from '@/app/snooze-dialog'
import { useKeys } from '@/app/use-keys'
import { useKeymap } from '@/app/use-settings'
import { useLauncherList } from '@/app/use-launcher-list'
import { useOpenFromNotification, usePushRefresh } from '@/app/use-push'
import { HostContext, useHost } from '@/app/use-host'
import { UsageContext, useUsage } from '@/app/use-usage'
import { needsYouList, withOverrides } from '@/domain/Board'
import type { LiveVltra } from '@/domain/Board'
import { countRows } from '@/domain/SessionState'
import type { Launch } from '@/domain/Vltra'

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
 * Around the tab showing (DESIGN.md "Clients" → Web): the tabs (Agents | Projects | Stats | Settings;
 * in the desktop header with the count line, the usage line, the host's load and the connection
 * when not live, or the phone's bottom tab bar, whose only other chrome is a reconnecting line
 * when the link is down) and Handled / Undo / Reopen. Each tab shows the open session (`?session=`) itself: Agents' pane, the split of
 * Projects and Stats (`SessionSplit`). Keys: the leader (`useLeaderKeys`), then a tab key, `1`–`9`
 * the Nth session or `c` the launcher (also `⌘K`: its palette, its list for the Projects pages,
 * and the auto-open of a launch started here); `Escape` closes the session.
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
  const host = useHost()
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

  useLeaderKeys()
  useEffect(() => trackInput(), [])

  useKeys({
    new: () => openLauncher(),
    help: () => setShortcutsOpen(true),
    goAgents: screen === 'agents' ? undefined : () => nav.show('agents'),
    goProjects: screen === 'projects' ? undefined : () => nav.show('projects'),
    goStats: screen === 'stats' ? undefined : () => nav.show('stats'),
    goSettings: screen === 'settings' ? undefined : () => nav.show('settings'),
    // From another tab, the Nth session that needs you opens in Agents (unfiltered); Agents binds
    // its own, counting everything its sidebar shows.
    session:
      screen === 'agents'
        ? undefined
        : index => {
            const item = needsYouList(view, now)[index]

            if (item !== undefined) nav.openSession(item.row.id)
          },
    Escape: selected === undefined ? undefined : selection.close
  })

  return (
    <VltraProvider vltra={vltra}>
      <LauncherProvider launcher={launcher}>
        <HandledProvider flow={flow}>
          <SnoozeProvider>
            <UsageContext value={usage}>
              <HostContext value={host}>
                <div className="flex min-h-dvh flex-col font-mono text-sm lg:h-dvh">
                  <VltraHeader
                    screen={screen}
                    counts={counts}
                    stream={stream}
                    connection={live.connection}
                    usage={usage}
                    host={host}
                    now={now}
                  />
                  <ConnectionLine stream={stream} connection={live.connection} />
                  <main className="flex min-h-0 flex-1 flex-col max-lg:pb-[calc(3.5rem+env(safe-area-inset-bottom))]">
                    {children}
                  </main>
                  <BottomTabs
                    screen={screen}
                    needYou={needYouCount(counts)}
                    onNew={() => openLauncher()}
                  />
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
              </HostContext>
            </UsageContext>
          </SnoozeProvider>
        </HandledProvider>
      </LauncherProvider>
    </VltraProvider>
  )
}
