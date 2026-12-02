'use client'

import { PlusIcon, SettingsIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { capacityText, isLow, isLowWindow, percentText, usageAccounts } from '@/app/usage-view'
import { relativeTime } from '@/app/vltra-format'
import type { VltraScreen } from '@/app/vltra-href'
import { NavLink } from '@/app/nav-link'
import { useKeymap } from '@/app/use-settings'
import type { StreamStatus } from '@/app/use-vltra-live'
import { Logo } from '@/components/brand/logo'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  VltraConnection,
  VltraCounts,
  UsagePool,
  UsageSummary,
  UsageWindow
} from '@/lib/data/vltra/types'
import { shortcutLabel } from '@/lib/data/vltra/keymap'
import { cn } from '@/lib/utils'

type LinkStatus = { readonly label: string; readonly detail: string; readonly healthy: boolean }

/** One status for two links: browser → Vltra (event stream) and Vltra → OpenCode (watcher). */
export const linkStatus = (stream: StreamStatus, connection: VltraConnection): LinkStatus => {
  if (stream === 'reconnecting') {
    return { label: 'reconnecting…', detail: 'Reconnecting to Vltra', healthy: false }
  }

  if (connection.status !== 'connected') {
    return {
      label: 'reconnecting to OpenCode…',
      detail:
        connection.error === undefined
          ? 'Vltra is reconnecting to OpenCode; rows may be stale'
          : `Vltra is reconnecting to OpenCode (${connection.error}); rows may be stale`,
      healthy: false
    }
  }

  return {
    label: 'live',
    detail:
      connection.version === undefined
        ? 'Connected to OpenCode'
        : `Connected to OpenCode ${connection.version}`,
    healthy: true
  }
}

/**
 * Whether `on` has lasted `delay` ms. The wait starts over when the page shows again, so a woken
 * phone gets the same grace to reconnect as a fresh load.
 */
function useSustained(on: boolean, delay: number) {
  const [sustained, setSustained] = useState(false)

  useEffect(() => {
    if (!on) return

    let timer = setTimeout(() => setSustained(true), delay)

    const restart = () => {
      if (document.visibilityState !== 'visible') return

      clearTimeout(timer)
      setSustained(false)
      timer = setTimeout(() => setSustained(true), delay)
    }

    document.addEventListener('visibilitychange', restart)

    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', restart)
      setSustained(false)
    }
  }, [on, delay])

  return on && sustained
}

/** Reconnects shorter than this (a page load, a woken phone) leave the phone's screen alone. */
const reconnectGrace = 3000

/**
 * The phone's connection status (the desktop header has its own): nothing while live; once a
 * reconnect has lasted `reconnectGrace`, a slim line on top, so stale rows never pass silently.
 */
export function ConnectionLine({
  stream,
  connection
}: {
  readonly stream: StreamStatus
  readonly connection: VltraConnection
}) {
  const link = linkStatus(stream, connection)
  const shown = useSustained(!link.healthy, reconnectGrace)

  return (
    <div role="status" className="sticky top-0 z-20 lg:hidden">
      {shown ? (
        <p className="bg-background text-destructive flex items-center gap-1.5 border-b px-3 py-1.5 text-xs">
          <span
            aria-hidden="true"
            className="bg-destructive inline-block size-1.5 animate-pulse rounded-full motion-reduce:animate-none"
          />
          {link.label}
          <span className="sr-only">{link.detail}</span>
        </p>
      ) : null}
    </div>
  )
}

/** How many sessions need me: blocked ones and finished ones not yet done (or snoozed). */
export const needYouCount = (counts: VltraCounts) => counts.blocked + counts.finished

/** `need you`, or `needs you` for one. */
export const needYouText = (count: number) => (count === 1 ? 'needs you' : 'need you')

/**
 * What working sessions are doing beyond running, each only when any: how many only wait, and the
 * subagents running now (`5 waiting`, `7 subagents`). The desktop brackets them after
 * `N working`; the phone's state block lists them after it.
 */
export const workingDetail = (counts: VltraCounts): ReadonlyArray<string> =>
  [
    counts.waiting > 0 ? `${counts.waiting} waiting` : undefined,
    counts.subagents > 0
      ? `${counts.subagents} ${counts.subagents === 1 ? 'subagent' : 'subagents'}`
      : undefined
  ].filter(part => part !== undefined)

/**
 * Whether `N working` shows: any working, or (a blocked row's running subagents count too) any
 * detail, so `0 working (2 subagents)` can show.
 */
export const showsWorking = (counts: VltraCounts) =>
  counts.working > 0 || workingDetail(counts).length > 0

function Separator() {
  return <span className="text-muted-foreground"> · </span>
}

/**
 * The count line: `4 need you · 17 working (5 waiting, 7 subagents) · 2 stuck` (needs me =
 * blocked + finished; waiting: working rows whose agent only waits; subagents: running now). Each
 * part shows only when any, so with nothing going on the line is empty.
 */
export function CountLine({ counts }: { readonly counts: VltraCounts }) {
  const needMe = needYouCount(counts)
  const detail = workingDetail(counts)

  const parts = [
    needMe > 0 ? (
      <span key="need-me" className="text-attention font-semibold whitespace-nowrap">
        {needMe} {needYouText(needMe)}
      </span>
    ) : undefined,
    showsWorking(counts) ? (
      <span key="working" className="whitespace-nowrap">
        {counts.working} working
        {detail.length > 0 ? (
          <span className="text-muted-foreground"> ({detail.join(', ')})</span>
        ) : null}
      </span>
    ) : undefined,
    counts.stuck > 0 ? (
      <span key="stuck" className="text-destructive whitespace-nowrap">
        {counts.stuck} stuck
      </span>
    ) : undefined
  ].filter(part => part !== undefined)

  return (
    <p aria-label="Session counts">
      {parts.flatMap((part, index) =>
        index === 0 ? [part] : [<Separator key={`separator-${part.key}`} />, part]
      )}
    </p>
  )
}

/** One window as the `usage` dashboard draws it: label, time to reset and % left, then a bar of what is left. */
function UsageWindowMeter({ window, now }: { readonly window: UsageWindow; readonly now: number }) {
  const low = isLowWindow(window)

  return (
    <div>
      <div className="flex justify-between gap-4">
        <span className="text-muted-foreground">{window.label}</span>
        <span className="whitespace-nowrap tabular-nums">
          {window.resetsAt === undefined || window.resetsAt <= now ? null : (
            <span className="text-muted-foreground mr-2.5">
              {relativeTime(now, window.resetsAt)}
            </span>
          )}
          <span className={cn(low && 'text-destructive')}>{percentText(window.left)}% left</span>
        </span>
      </div>
      <div
        role="meter"
        aria-label={window.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(window.left)}
        className="bg-muted mt-1.5 h-1 overflow-hidden rounded-full"
      >
        <span
          className={cn('block h-full rounded-full', low ? 'bg-destructive' : 'bg-foreground')}
          style={{ width: `${Math.min(100, Math.max(0, window.left))}%` }}
        />
      </div>
    </div>
  )
}

/**
 * A pool on hover: `Claude 85% of 200% left`, then each account with its windows as bars (5-hour,
 * weekly, monthly…), the same rows as the `usage` dashboard's account cards. The account the
 * proxy routes to comes first, marked `active`; a logged-out one comes last, marked `logged out`,
 * its last reading dimmed.
 */
export function UsagePoolDetail({ pool, now }: { readonly pool: UsagePool; readonly now: number }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="flex justify-between gap-4">
        <span>{pool.name}</span>
        <span className="text-muted-foreground tabular-nums">
          {pool.reading === undefined
            ? 'unavailable'
            : `${percentText(pool.reading.left)}%${capacityText(pool.reading)} left`}
          {pool.stale ? ' (last reading)' : null}
        </span>
      </p>
      {usageAccounts(pool).map(({ account, windows, active, loggedOut }) => (
        <section key={account} aria-label={account} className="flex flex-col gap-2.5">
          <h3 className="flex justify-between gap-4">
            <span className="truncate">{account}</span>
            {loggedOut ? (
              <span className="text-destructive shrink-0">logged out</span>
            ) : active ? (
              <span className="text-muted-foreground shrink-0">active</span>
            ) : null}
          </h3>
          <div className={cn('flex flex-col gap-2.5', loggedOut && 'opacity-40')}>
            {windows.map(window => (
              <UsageWindowMeter key={window.label} window={window} now={now} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

/**
 * The subscription quotas, condensed: `Claude 106% 2d · Codex 184% 4d · Go 32% 5d`,
 * each the % left of the longest window (weekly, Go's monthly), summed over a pool's accounts (red
 * at 10% of the capacity or less), then the time to that window's first reset and, in red, how many
 * of its accounts are logged out (`Claude 78% 4d (1 logged out)`); hovering (or focusing) a
 * pool shows its accounts' windows as bars (`UsagePoolDetail`). Desktops under 84rem leave it
 * out, where the count line could no longer sit centred beside it.
 */
export function UsageLine({ usage, now }: { readonly usage: UsageSummary; readonly now: number }) {
  if (usage.pools.length === 0) return null

  return (
    <p
      aria-label="Usage left"
      className="text-muted-foreground shrink-0 text-xs max-[84rem]:hidden"
    >
      {usage.pools.map((pool, index) => (
        <span key={pool.provider}>
          {index === 0 ? null : ' · '}
          <Tooltip>
            <TooltipTrigger
              delay={100}
              className="hover:text-foreground focus-visible:outline-ring cursor-default focus-visible:outline-1"
            >
              {pool.name}{' '}
              <span
                className={cn(
                  pool.reading !== undefined && isLow(pool.reading)
                    ? 'text-destructive'
                    : !pool.stale && 'text-foreground'
                )}
              >
                {pool.reading === undefined ? '–' : `${percentText(pool.reading.left)}%`}
              </span>
              {pool.resetAt === undefined || pool.resetAt <= now
                ? null
                : ` ${relativeTime(now, pool.resetAt)}`}
              {pool.loggedOutAccounts.length === 0 ? null : (
                <span className="text-destructive">
                  {` (${pool.loggedOutAccounts.length} logged out)`}
                </span>
              )}
            </TooltipTrigger>
            <TooltipContent className="w-72 p-3">
              <UsagePoolDetail pool={pool} now={now} />
            </TooltipContent>
          </Tooltip>
        </span>
      ))}
    </p>
  )
}

type Tab = {
  readonly screen: VltraScreen
  readonly label: string
  /** The phone's narrow tab bar draws this icon instead (the label stays for screen readers). */
  readonly icon?: LucideIcon
}

/**
 * The tabs, the same on desktop (header) and phone (bottom bar): Agents, Projects, Stats, Settings
 * (a gear on the phone, where four words and + do not fit).
 */
const tabs: ReadonlyArray<Tab> = [
  { screen: 'agents', label: 'Agents' },
  { screen: 'projects', label: 'Projects' },
  { screen: 'stats', label: 'Stats' },
  { screen: 'settings', label: 'Settings', icon: SettingsIcon }
]

/** Agents | Projects | Stats | Settings: header tabs on desktop. */
function HeaderTabs({ screen }: { readonly screen: VltraScreen }) {
  return (
    <nav aria-label="Pages" className="flex self-stretch">
      {tabs.map(tab => (
        <NavLink
          key={tab.screen}
          screen={tab.screen}
          current={tab.screen === screen}
          className="text-muted-foreground hover:text-foreground aria-[current=page]:border-b-foreground aria-[current=page]:text-foreground focus-visible:ring-ring/50 flex items-center border-b-2 border-b-transparent px-3 outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  )
}

/**
 * Agents | Projects | Stats | gear | +: the phone's bottom tab bar (no header there;
 * `ConnectionLine` shows only while reconnecting), 56px over the safe area: the tab showing in
 * ink, semibold, under a 2px rule; Agents followed by how many sessions need you, in green, when
 * any; Settings a drawn gear; + (in green) opens the launcher, full screen.
 */
export function BottomTabs({
  screen,
  needYou = 0,
  onNew
}: {
  readonly screen: VltraScreen
  /** The needs-you count (`needYouCount`), unfiltered like the desktop's count line. */
  readonly needYou?: number
  readonly onNew?: () => void
}) {
  return (
    <nav
      aria-label="Pages"
      className="bg-background fixed inset-x-0 bottom-0 z-20 flex border-t pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {tabs.map(tab => (
        <NavLink
          key={tab.screen}
          screen={tab.screen}
          current={tab.screen === screen}
          className={cn(
            'text-muted-foreground aria-[current=page]:border-t-foreground aria-[current=page]:text-foreground focus-visible:ring-ring/50 -mt-px flex h-14 items-center justify-center gap-1.5 border-t-2 border-t-transparent text-[13px] outline-none focus-visible:ring-[3px] focus-visible:ring-inset aria-[current=page]:font-semibold',
            tab.icon === undefined ? 'flex-1' : 'w-13'
          )}
        >
          {tab.icon === undefined ? (
            tab.label
          ) : (
            <>
              <tab.icon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
              <span className="sr-only">{tab.label}</span>
            </>
          )}
          {/* Hidden from the tab's name (still "Agents"); Agents' state block says it in words. */}
          {tab.screen === 'agents' && needYou > 0 ? (
            <span
              aria-hidden="true"
              data-count
              className="text-attention text-[11px] font-semibold tabular-nums"
            >
              {needYou}
            </span>
          ) : null}
        </NavLink>
      ))}
      {onNew === undefined ? null : (
        <button
          type="button"
          aria-label="New (launcher)"
          onClick={onNew}
          className="text-attention focus-visible:ring-ring/50 flex h-14 w-15 items-center justify-center border-l outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
        >
          <PlusIcon aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
        </button>
      )}
    </nav>
  )
}

/**
 * Desktop only (the phone has the tab bar and `ConnectionLine`): the logo and the tabs on the left
 * (the logo is the title), the count line centred, on the right the usage line, the launcher's
 * New, `?` (the keys) and the connection.
 */
export function VltraHeader({
  screen,
  counts,
  stream,
  connection,
  usage,
  now,
  onNew,
  onShortcuts
}: {
  readonly screen: VltraScreen
  readonly counts: VltraCounts
  readonly stream: StreamStatus
  readonly connection: VltraConnection
  /** The subscription quotas, once loaded. */
  readonly usage?: UsageSummary | undefined
  readonly now?: number
  readonly onNew?: () => void
  /** Opens the keys (`?`). */
  readonly onShortcuts?: () => void
}) {
  const keymap = useKeymap()

  const link = linkStatus(stream, connection)

  return (
    <header className="bg-background/95 supports-backdrop-filter:bg-background/80 sticky top-0 z-20 grid h-12 grid-cols-[1fr_auto_1fr] items-center gap-x-4 border-b px-4 backdrop-blur-sm max-lg:hidden">
      <div className="flex items-center self-stretch">
        <h1 className="mr-6 flex items-center self-stretch">
          <NavLink
            screen="agents"
            className="focus-visible:ring-ring/50 flex items-center self-stretch outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
          >
            <Logo />
          </NavLink>
        </h1>
        <HeaderTabs screen={screen} />
      </div>
      <div className="text-sm whitespace-nowrap">
        <CountLine counts={counts} />
      </div>
      <div className="flex items-center justify-end gap-x-5 whitespace-nowrap">
        {usage === undefined || now === undefined ? null : <UsageLine usage={usage} now={now} />}
        {onNew === undefined ? null : (
          <Button
            variant="outline"
            size="sm"
            onClick={onNew}
            title={`New: open a repo or start a worktree (${shortcutLabel(keymap, 'launcher')}, ${shortcutLabel(keymap, 'new')})`}
          >
            New
          </Button>
        )}
        {onShortcuts === undefined ? null : (
          <button
            type="button"
            onClick={onShortcuts}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 -mx-1.5 px-1.5 text-xs outline-none focus-visible:ring-[3px]"
          >
            ?
          </button>
        )}
        <p role="status" title={link.detail} className="flex shrink-0 items-center gap-1.5 text-xs">
          <span
            aria-hidden="true"
            className={cn(
              'inline-block size-1.5 rounded-full',
              link.healthy
                ? 'bg-attention'
                : 'bg-destructive animate-pulse motion-reduce:animate-none'
            )}
          />
          <span className={link.healthy ? 'text-muted-foreground' : 'text-destructive'}>
            {link.label}
          </span>
          <span className="sr-only">{link.detail}</span>
        </p>
      </div>
    </header>
  )
}
