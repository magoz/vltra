import { Context } from 'effect'
import type { Effect, Option } from 'effect'
import type { CiStatus } from '@/domain/Vltra'

/** The run queue averaged over 1, 5 and 15 minutes (`/proc/loadavg`). */
export type LoadAverage = {
  readonly one: number
  readonly five: number
  readonly fifteen: number
}

/** The share of time (%) tasks waited on a resource, over the last 10, 60 and 300 seconds. */
export type PressureWindow = {
  readonly avg10: number
  readonly avg60: number
  readonly avg300: number
}

/**
 * Pressure stall information (`/proc/pressure/*`): `some` (at least one task stalled), `full`
 * (every runnable task stalled at once; absent where the kernel does not report it).
 */
export type Pressure = {
  readonly some: PressureWindow
  readonly full: PressureWindow | undefined
}

/** `/proc/meminfo`, in bytes. */
export type MemoryInfo = {
  readonly total: number
  /** What new work can get without swapping (`MemAvailable`), page cache included. */
  readonly available: number
  readonly swapTotal: number
  readonly swapFree: number
}

/** One filesystem's space (`statfs`), in bytes, as `df` counts it. */
export type DiskUse = {
  readonly total: number
  readonly used: number
  /** Free for unprivileged users (the root reserve excluded). */
  readonly available: number
}

/**
 * A cgroup's memory pressure (its `memory.pressure`: its own tasks only). `path` is under the cgroup
 * v2 root, as `/proc/<pid>/cgroup` names it: `/user.slice/…/session.slice/opencode.service`.
 */
export type CgroupPressure = { readonly path: string; readonly memory: Pressure }

/**
 * Memory pressure of what the owner uses: OpenCode's service (its server and the agents' shells)
 * and this Vltra, each in a cgroup of its own (systemd), so a hungry job elsewhere shows as its own.
 */
export type CgroupReading = {
  /** OpenCode's server's cgroup (its pid from OpenCode's service file); absent when unknown. */
  readonly opencode: CgroupPressure | undefined
  /** This Vltra's cgroup. */
  readonly vltra: CgroupPressure | undefined
}

/** The machine at one moment. Each part absent when its source is (no PSI, no swap file…). */
export type HostReading = {
  readonly hostname: string
  readonly cores: number
  /** Seconds since boot. */
  readonly uptime: number
  readonly load: LoadAverage
  readonly memory: MemoryInfo | undefined
  readonly cpuPressure: Pressure | undefined
  readonly memoryPressure: Pressure | undefined
  /** Absent without cgroup v2 PSI (none of its three parts readable). */
  readonly cgroups: CgroupReading | undefined
  /** The launcher roots' filesystem (where the worktrees live). */
  readonly disk: DiskUse | undefined
}

/** Whose cgroup it is when Vltra knows: OpenCode's server's, or this Vltra's. */
export type ScopeRole = 'opencode' | 'vltra'

/**
 * One leaf cgroup holding processes (an agent's pnpm command's `run-*.scope`, a service, a Docker
 * container) at one moment: its counters as the kernel keeps them and the process that stands for
 * it.
 */
export type ScopeReading = {
  /** Under the cgroup v2 root: `/user.slice/…/app.slice/run-p1-i2.scope`. */
  readonly path: string
  readonly role: ScopeRole | undefined
  /**
   * Set for a process tree an agent started inside OpenCode's (or Vltra's) cgroup, split out of it
   * (`<cgroup>#<root pid>`): a command, not the service.
   */
  readonly within: ScopeRole | undefined
  /** CPU time used since it started, microseconds (`cpu.stat` `usage_usec`). */
  readonly usage: number
  /** In RAM (`memory.current`, its page cache included), bytes. */
  readonly memory: number
  /** Swapped out (`memory.swap.current`), bytes. */
  readonly swap: number
  /** Its own tasks' memory stall (`memory.pressure` `some`); absent without PSI. */
  readonly pressure: PressureWindow | undefined
  /** How many processes it holds. */
  readonly pids: number
  /** The command line of its oldest process with a readable one; empty when none is. */
  readonly argv: ReadonlyArray<string>
  /** Its processes' names (`next-server`, `workerd`), most frequent first, at most eight. */
  readonly names: ReadonlyArray<string>
  /** Browsers it runs: Chrome processes whose parent is not one (`+ 4 Chromes`). */
  readonly browsers: number
  /**
   * The oldest process's folder, else its nearest ancestor's (a sandboxed agent shell hides its
   * own); absent when none is readable.
   */
  readonly cwd: string | undefined
  /** When its oldest process started, epoch ms. */
  readonly started: number | undefined
  /**
   * The OpenCode session whose agent started it (`OPENCODE_SESSION_ID` in the oldest process's
   * environment, else its nearest ancestor's); absent for anything else, or when hidden.
   */
  readonly session: string | undefined
}

/** Every leaf cgroup under `user.slice` and `system.slice`, read at `at`. */
export type ScopesReading = {
  readonly ci?: CiStatus | undefined
  /** Epoch ms. */
  readonly at: number
  /** The whole machine's CPU time since boot, microseconds (the root's `cpu.stat`). */
  readonly usage: number | undefined
  readonly scopes: ReadonlyArray<ScopeReading>
}

export type HostOperations = {
  /** The machine's load, memory, pressure and disk; none off Linux (no `/proc/loadavg`). */
  readonly reading: Effect.Effect<Option.Option<HostReading>>
  /**
   * The leaf cgroups and their counters (bounded in count and time); none without cgroup v2 or when
   * the walk ran out of time.
   */
  readonly scopes: Effect.Effect<Option.Option<ScopesReading>>
}

/**
 * The host Vltra, OpenCode and every agent share (Linux `/proc`, cgroup v2): how loaded it is, and
 * its cgroups' counters, which the sampler turns into who uses it. Read-only.
 */
export class Host extends Context.Service<Host, HostOperations>()('@vltra/Host') {}
