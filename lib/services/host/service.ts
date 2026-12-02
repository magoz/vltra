import { Context } from 'effect'
import type { Effect, Option } from 'effect'

/** The run queue averaged over 1, 5 and 15 minutes (`/proc/loadavg`). */
export type LoadAverage = {
  readonly one: number
  readonly five: number
  readonly fifteen: number
}

/** The share of time (%) tasks waited on a resource, over the last 10 and 60 seconds. */
export type PressureWindow = { readonly avg10: number; readonly avg60: number }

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
 * Memory pressure by cgroup: whether what the owner uses waits on memory, not only the machine.
 * systemd puts OpenCode (its server and the agents' shells), Vltra and each `systemd-run --scope`
 * (agents' pnpm commands) in cgroups of their own, so one hungry job shows as its own.
 */
export type CgroupReading = {
  /** OpenCode's server's cgroup (its pid from OpenCode's service file); absent when unknown. */
  readonly opencode: CgroupPressure | undefined
  /** This Vltra's cgroup. */
  readonly vltra: CgroupPressure | undefined
  /**
   * Of the cgroups holding processes under `user.slice` and `system.slice` (OpenCode's and Vltra's
   * aside), the one waiting most on memory over the last 10 s, with its pids; absent when none
   * waited.
   */
  readonly busiest: (CgroupPressure & { readonly pids: ReadonlyArray<number> }) | undefined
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

/** Whose process it is when Vltra knows: OpenCode's server, or this Vltra. */
export type ProcessRole = 'opencode' | 'vltra'

/** One process: what it costs now. */
export type ProcessUsage = {
  readonly pid: number
  /** Its command name (`/proc/<pid>/stat`'s, a version suffix dropped: `next-server`). */
  readonly name: string
  /**
   * Its working directory, else its nearest ancestor's when it hides its own (a sandboxed agent
   * shell's); absent when none is readable (another user's).
   */
  readonly cwd: string | undefined
  /** Cores it used lately (CPU seconds per second over the last sample window). */
  readonly cores: number
  /** Resident plus swapped-out memory, bytes. */
  readonly memory: number
  readonly role: ProcessRole | undefined
}

export type HostOperations = {
  /** The machine's load, memory, pressure and disk; none off Linux (no `/proc/loadavg`). */
  readonly reading: Effect.Effect<Option.Option<HostReading>>
  /**
   * Every readable process with its CPU over the time since the previous call (or over a short
   * wait when there is none recent) and its memory. Bounded in count and time; none when `/proc`
   * cannot be listed or the walk ran out of time.
   */
  readonly processes: Effect.Effect<Option.Option<ReadonlyArray<ProcessUsage>>>
  /**
   * The given processes (a cgroup's), read as `processes` reads each but without a second sample:
   * their CPU is averaged over their life. Gone or unreadable ones are left out.
   */
  readonly processesOf: (pids: ReadonlyArray<number>) => Effect.Effect<ReadonlyArray<ProcessUsage>>
}

/**
 * The host Vltra, OpenCode and every agent share (Linux `/proc`): how loaded it is, and on request
 * which processes load it. Read-only.
 */
export class Host extends Context.Service<Host, HostOperations>()('@vltra/Host') {}
