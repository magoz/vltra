import { fromSnapshot } from '#domain/Board'
import { idleMerges } from '#domain/testing/MergesFixtures'
import type { LiveVltra } from '#domain/Board'
import { defaultSettings } from '#domain/Vltra'
import type { LauncherList, UsageSummary, VltraRow } from '#domain/Vltra'
import { defaultHostRange } from '#domain/HostHistory'
import { quietHost } from '#domain/testing/HostFixtures'
import { Option, Predicate } from 'effect'
import { projectsInit } from '../../projects/ProjectsModel.ts'
import { AppRoute } from '../../routes.ts'
import type { DashboardRoute } from '../../routes.ts'
import { now, row, snapshotOf, working } from '../../testing/Fixtures.ts'
import type { ShellModel } from '../ShellModel.ts'

// The shell's tests share a vltra with a session in every place the Agents tab shows.

/** The dashboard's route at `url` (`/`, `/?session=…`). */
export const routeAt = (url: string): DashboardRoute => {
  const route = Option.getOrThrow(AppRoute.parse(url))

  if (!Predicate.isTagged(route, 'Dashboard')) throw new Error(`${url} is not the dashboard`)

  return route
}

/**
 * Needs me: `ses_blocked` (blocked), `ses_a` (finished 5m ago), `ses_b` (finished 10m ago, its run
 * failed). Working: `ses_busy`. Snoozed: `ses_snoozed`. Done: `ses_done`.
 */
export const rows: ReadonlyArray<VltraRow> = [
  row('ses_blocked', {
    title: 'Needs a permission',
    state: 'blocked',
    ownState: 'blocked',
    pending: { permissions: 1, forms: 0 }
  }),
  row('ses_a', { title: 'Port the header' }),
  row('ses_b', {
    title: 'Fix the flaky test',
    outcome: 'failed',
    idle: now - 10 * 60_000,
    activeAt: now - 10 * 60_000
  }),
  working('ses_busy', { title: 'Wait for CI' }),
  row('ses_snoozed', {
    title: 'Review the stats',
    snoozedUntil: now + 60 * 60_000,
    idle: now - 20 * 60_000,
    activeAt: now - 20 * 60_000
  }),
  row('ses_done', {
    title: 'Ship the usage line',
    state: 'handled',
    ownState: 'handled',
    handled: now - 30 * 60_000,
    idle: now - 30 * 60_000,
    activeAt: now - 30 * 60_000
  })
]

export const liveOf = (shown: ReadonlyArray<VltraRow> = rows): LiveVltra =>
  fromSnapshot(snapshotOf(shown))

export const noLaunchers: LauncherList = { generatedAt: now, entries: [] }

/**
 * Every query loaded: the vltra of `shown`, the default settings, no launcher entries, no quotas
 * (the `usage` dashboard unreachable) and a quiet host.
 */
export const loadedQueries = (shown: ReadonlyArray<VltraRow> = rows) => ({
  live: liveOf(shown),
  settings: defaultSettings,
  launcher: noLaunchers,
  usage: noUsage,
  host: quietHost,
  merges: idleMerges
})

export const noUsage: UsageSummary = { pools: [] }

/** The shell at `url` once the clock read `now`, nothing else going on. */
export const shellAt = (url: string, fields: Partial<ShellModel> = {}): ShellModel => ({
  route: routeAt(url),
  now,
  launchesNow: null,
  overrides: new Map(),
  undos: new Map(),
  pushedOn: null,
  cursor: null,
  openSection: null,
  filterOpen: false,
  snoozing: null,
  listedOpen: null,
  createdSession: null,
  toasts: 0,
  leaderAt: null,
  helpOpen: false,
  appWindow: { standalone: false, overlay: false },
  linked: true,
  updateWaiting: false,
  dismissing: new Set(),
  controlFocused: false,
  hostPanelOpen: false,
  hostPanelOpens: 0,
  hostRange: '10m',
  phone: false,
  meterSheet: null,
  launcher: null,
  launcherOpens: 0,
  awaitedLaunch: null,
  recordingKey: false,
  statsSample: null,
  ...projectsInit,
  ...fields
})

/** The shell's props at `url`: the page's build `build-1`, not a Mac. */
export const shellProps = (url: string) => ({
  route: routeAt(url),
  openSection: null,
  build: 'build-1',
  mac: false,
  hostRange: defaultHostRange,
  phone: false,
  timeZone: 'UTC'
})
