import type {
  CgroupPressure,
  LoadAverage,
  MemoryInfo,
  Pressure,
  PressureWindow
} from '@/lib/services/host/service'

// Parsers for the Linux `/proc` files the host service reads. Pure: each takes the file's text and
// answers undefined when it is not the shape the kernel writes (another OS, a container's stub).

const finite = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value)

/** `/proc/loadavg`: `22.65 22.22 19.80 7/8370 1642482`. */
export const parseLoadAverage = (text: string): LoadAverage | undefined => {
  const [one, five, fifteen] = text.trim().split(/\s+/).slice(0, 3).map(Number)

  return finite(one) && finite(five) && finite(fifteen) ? { one, five, fifteen } : undefined
}

/** `/proc/uptime`: seconds since boot, then idle seconds summed over the cores. */
export const parseUptime = (text: string): number | undefined => {
  const seconds = Number(text.trim().split(/\s+/)[0])

  return Number.isFinite(seconds) && text.trim() !== '' ? seconds : undefined
}

/** `Key:   1234 kB` lines as bytes (fields without a unit are counts, kept as they are). */
const kilobyteFields = (text: string): ReadonlyMap<string, number> =>
  new Map(
    text.split('\n').flatMap(line => {
      const match = /^([^:\s]+):\s+(\d+)(?:\s+(kB))?\s*$/.exec(line)

      if (match === null) return []

      const [, key = '', value = '', unit] = match

      return [[key, Number(value) * (unit === undefined ? 1 : 1024)] as const]
    })
  )

/** `/proc/meminfo`: total and available memory, swap; undefined without the first two. */
export const parseMemInfo = (text: string): MemoryInfo | undefined => {
  const fields = kilobyteFields(text)
  const total = fields.get('MemTotal')
  const available = fields.get('MemAvailable')

  if (!finite(total) || !finite(available)) return undefined

  return {
    total,
    available,
    swapTotal: fields.get('SwapTotal') ?? 0,
    swapFree: fields.get('SwapFree') ?? 0
  }
}

const pressureWindow = (line: string | undefined): PressureWindow | undefined => {
  if (line === undefined) return undefined

  const value = (key: string) => Number(new RegExp(`\\b${key}=([\\d.]+)`).exec(line)?.[1])
  const avg10 = value('avg10')
  const avg60 = value('avg60')

  return Number.isFinite(avg10) && Number.isFinite(avg60) ? { avg10, avg60 } : undefined
}

/**
 * `/proc/pressure/cpu` or `memory`, or a cgroup's `memory.pressure` (the same format, its own
 * tasks only): `some avg10=11.20 avg60=6.56 avg300=5.35 total=…`, then the same for `full` (absent
 * from older kernels' cpu file).
 */
export const parsePressure = (text: string): Pressure | undefined => {
  const lines = text.split('\n')
  const some = pressureWindow(lines.find(line => line.startsWith('some ')))

  if (some === undefined) return undefined

  return { some, full: pressureWindow(lines.find(line => line.startsWith('full '))) }
}

/**
 * `/proc/<pid>/cgroup`: the process's cgroup v2 path under the hierarchy's root (the `0::` line,
 * `0::/user.slice/…/opencode.service`). Undefined without one (cgroup v1 only, or not Linux).
 */
export const parseCgroupPath = (text: string): string | undefined => {
  const line = text.split('\n').find(item => item.startsWith('0::'))
  const cgroup = line?.slice(3).trim()

  return cgroup !== undefined && cgroup.startsWith('/') ? cgroup : undefined
}

/** A cgroup's `cgroup.procs`: one pid per line. */
export const parseCgroupProcs = (text: string): ReadonlyArray<number> =>
  text
    .split('\n')
    .map(line => line.trim())
    .filter(line => /^\d+$/.test(line))
    .map(Number)

/**
 * The cgroup waiting most on memory now (`some` avg10), `excluded` ones aside; ties keep the first.
 * Undefined when none waited at all.
 */
export const busiestCgroup = <Group extends CgroupPressure>(
  groups: ReadonlyArray<Group>,
  excluded: ReadonlySet<string>
): Group | undefined =>
  groups.reduce<Group | undefined>(
    (best, group) =>
      excluded.has(group.path) ||
      group.memory.some.avg10 <= 0 ||
      (best !== undefined && group.memory.some.avg10 <= best.memory.some.avg10)
        ? best
        : group,
    undefined
  )

/** The part of `/proc/<pid>/stat` the heaviest list needs. */
export type ProcStat = {
  readonly pid: number
  /** Its parent's pid. */
  readonly ppid: number
  /** The command name as the kernel keeps it (15 characters at most). */
  readonly comm: string
  /** `R` running, `S` sleeping, … `Z` a zombie (exited, not yet reaped). */
  readonly state: string
  /** User plus system CPU time, in clock ticks. */
  readonly ticks: number
  /** When it started, in clock ticks after boot: tells a reused pid from the process before. */
  readonly start: number
}

/**
 * `/proc/<pid>/stat`: `pid (comm) state ppid … utime stime … starttime …`. The name may hold
 * spaces and parentheses, so the fields count from the last `)`: utime and stime are fields 14
 * and 15, starttime field 22.
 */
export const parseStat = (text: string): ProcStat | undefined => {
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')

  if (open < 0 || close < open) return undefined

  const pid = Number(text.slice(0, open).trim())

  const rest = text
    .slice(close + 1)
    .trim()
    .split(/\s+/)

  const field = (number: number) => Number(rest[number - 3])
  const ppid = field(4)
  const ticks = field(14) + field(15)
  const start = field(22)

  if (
    !Number.isInteger(pid) ||
    !Number.isInteger(ppid) ||
    !Number.isFinite(ticks) ||
    !Number.isFinite(start)
  ) {
    return undefined
  }

  return { pid, ppid, comm: text.slice(open + 1, close), state: rest[0] ?? '', ticks, start }
}

/** A process's memory, bytes. */
export type ProcMemory = {
  /** Resident in RAM (`VmRSS`). */
  readonly rss: number
  /** Swapped out (`VmSwap`). */
  readonly swap: number
}

/**
 * `/proc/<pid>/status`: resident and swapped-out memory, bytes (kernel threads have neither: 0).
 */
export const parseStatus = (text: string): ProcMemory => {
  const fields = kilobyteFields(text)

  return { rss: fields.get('VmRSS') ?? 0, swap: fields.get('VmSwap') ?? 0 }
}

/**
 * A command name without the version some programs put in their title (`next-server (v16.4.1)`,
 * cut by the kernel to `next-server (v1`), so the same program groups as one.
 */
export const processName = (comm: string): string => {
  const name = comm.replace(/ \(.*$/, '').trim()

  return name === '' ? comm : name
}

/** `readlink /proc/<pid>/cwd`, without the ` (deleted)` the kernel adds for a removed folder. */
export const cwdPath = (link: string): string => link.replace(/ \(deleted\)$/, '')

/**
 * Cores a process used between two readings of its CPU ticks: CPU seconds per wall second. `tick`
 * is the kernel's clock ticks per second (`getconf CLK_TCK`).
 */
export const coresUsed = (input: {
  readonly before: number
  readonly after: number
  readonly seconds: number
  readonly tick: number
}): number =>
  input.seconds <= 0 ? 0 : Math.max(0, (input.after - input.before) / input.tick / input.seconds)

/** How far up the parents a folder is looked for. */
export const maxAncestors = 32

/**
 * Each process's folder, or where its nearest ancestor with a readable one runs: an agent's
 * sandboxed or non-dumpable shell hides its own (`readlink` refused), not its parent's, so its test
 * runners still land in the worktree they run in. Undefined when no ancestor's is readable either.
 */
export const inheritedFolders = (
  processes: ReadonlyArray<{
    readonly pid: number
    readonly ppid: number
    readonly cwd: string | undefined
  }>
): ReadonlyMap<number, string | undefined> => {
  const byPid = new Map(processes.map(item => [item.pid, item]))

  const folderOf = (pid: number): string | undefined => {
    let current = byPid.get(pid)

    for (let step = 0; current !== undefined && step < maxAncestors; step += 1) {
      if (current.cwd !== undefined) return current.cwd

      current = byPid.get(current.ppid)
    }

    return undefined
  }

  return new Map(processes.map(item => [item.pid, folderOf(item.pid)]))
}
