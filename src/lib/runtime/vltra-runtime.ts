import { Cause, Effect, Exit, Layer, ManagedRuntime } from 'effect'
import { CiLive } from '@/lib/data/vltra/ci'
import type { Ci } from '@/lib/data/vltra/ci'
import { GitHubStatsLive } from '@/lib/data/vltra/github-stats'
import { HostSampler, HostSamplerLive } from '@/lib/data/vltra/host-sampler'
import type { GitHubStats } from '@/lib/data/vltra/github-stats'
import { LaunchesLive } from '@/lib/data/vltra/launches'
import type { Launches } from '@/lib/data/vltra/launches'
import { NotifierLive } from '@/lib/data/vltra/notifier'
import { SessionSummaries, SessionSummariesLive } from '@/lib/data/vltra/session-detail'
import { ShellPortsLive } from '@/lib/data/vltra/shell-ports'
import { StatsLive } from '@/lib/data/vltra/stats'
import type { Stats } from '@/lib/data/vltra/stats'
import { VltraStore, VltraStoreLive } from '@/lib/data/vltra/store'
import { VltraWatcherLive } from '@/lib/data/vltra/watcher'
import { exitOnSignals } from '@/lib/runtime/shutdown'
import { CiFilesLive } from '@/lib/services/ci-files/live-layer'
import type { CiFiles } from '@/lib/services/ci-files/service'
import { DirectoriesLive } from '@/lib/services/directories/live-layer'
import type { Directories } from '@/lib/services/directories/service'
import { DockerLive } from '@/lib/services/docker/live-layer'
import type { Docker } from '@/lib/services/docker/service'
import { GitHubLive } from '@/lib/services/github/live-layer'
import type { GitHub } from '@/lib/services/github/service'
import { HostHistoryFileLive } from '@/lib/services/host-history/live-layer'
import { HostLive } from '@/lib/services/host/live-layer'
import type { Host } from '@/lib/services/host/service'
import { OpenCodeLive } from '@/lib/services/opencode/live-layer'
import type { OpenCodeUnavailableError } from '@/lib/services/opencode/errors'
import type { OpenCode } from '@/lib/services/opencode/service'
import { ProcessesLive } from '@/lib/services/processes/live-layer'
import type { Processes } from '@/lib/services/processes/service'
import { PushLive } from '@/lib/services/push/live-layer'
import type { Push } from '@/lib/services/push/service'
import { ReposLive } from '@/lib/services/repos/live-layer'
import { SettingsLive } from '@/lib/services/settings/live-layer'
import type { Settings } from '@/lib/services/settings/service'
import type { Repos } from '@/lib/services/repos/service'
import { UsageLive } from '@/lib/services/usage/live-layer'
import type { Usage } from '@/lib/services/usage/service'
import { WorktreesLive } from '@/lib/services/worktrees/live-layer'
import type { Worktrees } from '@/lib/services/worktrees/service'

export type VltraServices =
  | VltraStore
  | OpenCode
  | SessionSummaries
  | Stats
  | GitHubStats
  | Directories
  | Processes
  | Repos
  | Worktrees
  | Docker
  | Launches
  | Usage
  | Host
  | HostSampler
  | GitHub
  | Push
  | Settings
  | Ci
  | CiFiles

/**
 * Store + OpenCode client + session folder and shell port checks + finished-run summary and stats caches (GitHub's
 * merged pull requests too) + the launcher's repositories, worktree retirement (and its test databases' Docker) and launch registry + the subscription
 * quotas + the host's load + the box's CI + Web Push + the user's settings, with the watcher, the notifier, the host sampler (and any running launch) forked for the
 * lifetime of the runtime.
 */
export const VltraLayer = Layer.mergeAll(
  VltraWatcherLive(),
  ShellPortsLive(),
  NotifierLive,
  SessionSummariesLive,
  GitHubStatsLive,
  LaunchesLive(),
  CiLive,
  // Its hour survives restarts in Vltra's host history file.
  HostSamplerLive.pipe(Layer.provide(HostHistoryFileLive))
).pipe(
  // GitHub's stats start all time where OpenCode's do (`Stats.firstMessage`).
  Layer.provideMerge(StatsLive),
  Layer.provideMerge(VltraStoreLive),
  Layer.provideMerge(PushLive),
  Layer.provideMerge(SettingsLive),
  Layer.provideMerge(OpenCodeLive),
  Layer.provideMerge(DirectoriesLive),
  Layer.provideMerge(ProcessesLive),
  Layer.provideMerge(ReposLive),
  Layer.provideMerge(WorktreesLive),
  Layer.provideMerge(DockerLive),
  Layer.provideMerge(CiFilesLive),
  Layer.provideMerge(UsageLive),
  Layer.provideMerge(HostLive),
  Layer.provideMerge(GitHubLive)
)

// Fails to build only on invalid configuration (e.g. a malformed OPENCODE_URL).
type VltraRuntime = ManagedRuntime.ManagedRuntime<VltraServices, OpenCodeUnavailableError>

// Next bundles `instrumentation.ts`, route handlers, and server actions separately, and dev
// reloads re-evaluate modules; the one runtime lives on `globalThis` so every bundle (and every
// reload) shares a single watcher.
const runtimeKey: unique symbol = Symbol.for('vltra.runtime')

const stoppedKey: unique symbol = Symbol.for('vltra.stopped')

const scope: typeof globalThis & { [runtimeKey]?: VltraRuntime; [stoppedKey]?: true } = globalThis

export const getVltraRuntime = (): VltraRuntime => {
  // During shutdown, never build a second runtime (e.g. for an event stream reconnecting over a
  // kept-alive connection): the request fails and the browser reconnects to the next server.
  if (scope[stoppedKey] === true) throw new Error('Vltra is shutting down')

  const existing = scope[runtimeKey]

  if (existing !== undefined) return existing

  const runtime = ManagedRuntime.make(VltraLayer)

  scope[runtimeKey] = runtime

  return runtime
}

/** Builds the runtime (which forks the watcher). Safe to call more than once. */
export const startVltra = (): Promise<void> =>
  getVltraRuntime()
    .runPromise(Effect.asVoid(VltraStore))
    .catch((error: Error) => {
      console.error('Vltra failed to start', error)
    })

/**
 * Disposes the runtime: stops the watcher and closes the store, which ends every open
 * `GET /api/vltra/events` stream. Next's graceful shutdown (`server.close`) waits for open
 * connections, so without this a connected dashboard keeps `next start` alive after SIGTERM.
 */
export const stopVltra = async (): Promise<void> => {
  const runtime = scope[runtimeKey]

  scope[stoppedKey] = true

  if (runtime === undefined) return

  delete scope[runtimeKey]
  await runtime.dispose()
}

/**
 * Saves what must outlive the process (the host's last hour and day), synchronously, so the signal handler
 * is done with it before Next's own handler can exit. Nothing while the runtime is not built yet.
 */
export const flushVltra = (): void => {
  const context = scope[runtimeKey]?.cachedContext

  if (context === undefined) return

  const save = Effect.gen(function* () {
    const sampler = yield* HostSampler

    yield* sampler.save
  })

  const exit = Effect.runSyncExit(Effect.provide(save, context))

  if (Exit.isFailure(exit)) {
    console.error('Vltra failed to save the host history', Cause.pretty(exit.cause))
  }
}

/**
 * Next's own SIGTERM/SIGINT handler closes the HTTP server and waits for open connections;
 * stopping Vltra ends its event streams, and the deadline (`exitOnSignals`) ends the proxied
 * OpenCode connections nothing else closes, so `systemctl restart vltra` takes seconds.
 */
export const stopVltraOnSignals = () =>
  exitOnSignals({
    on: (signal, listener) => process.once(signal, listener),
    flush: flushVltra,
    stop: stopVltra,
    after: (ms, exit) => setTimeout(exit, ms).unref(),
    exit: code => process.exit(code)
  })

/**
 * Runs `effect` on the shared runtime. `signal` (a route's `request.signal`) interrupts it when it
 * aborts, so work for a browser that went away stops; the promise then rejects.
 */
export const runVltra = <A, E>(
  effect: Effect.Effect<A, E, VltraServices>,
  options?: { readonly signal?: AbortSignal }
): Promise<A> => getVltraRuntime().runPromise(effect, options)

/** `runVltra`, settling with the effect's `Exit` (an aborted `signal`'s interruption too). */
export const runVltraExit = <A, E>(
  effect: Effect.Effect<A, E, VltraServices>,
  options?: { readonly signal?: AbortSignal }
): Promise<Exit.Exit<A, E | OpenCodeUnavailableError>> =>
  getVltraRuntime().runPromiseExit(effect, options)
