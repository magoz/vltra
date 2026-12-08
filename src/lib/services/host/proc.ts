import type { LoadAverage, MemoryInfo, Pressure, PressureWindow } from '@/lib/services/host/service'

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
  const avg300 = value('avg300')

  return Number.isFinite(avg10) && Number.isFinite(avg60) && Number.isFinite(avg300)
    ? { avg10, avg60, avg300 }
    : undefined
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

/** A cgroup's `cpu.stat`: its CPU time, microseconds (`usage_usec`); undefined without it. */
export const parseCpuUsage = (text: string): number | undefined => {
  const value = Number(/^usage_usec (\d+)$/m.exec(text)?.[1])

  return Number.isFinite(value) ? value : undefined
}

/** A cgroup's byte counter (`memory.current`, `memory.swap.current`): a whole number. */
export const parseBytes = (text: string): number | undefined => {
  const trimmed = text.trim()

  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined
}

/** `/proc/<pid>/cmdline`: its arguments, NUL-separated (empty for kernel threads and zombies). */
export const parseCmdline = (text: string): ReadonlyArray<string> =>
  text.split('\0').filter((part, index, all) => part !== '' || index < all.length - 1)

/**
 * `/proc/<pid>/environ`: the OpenCode session whose agent ran it (`OPENCODE_SESSION_ID`, which
 * OpenCode sets in every shell it starts, and their children inherit). Nothing else is kept.
 */
export const parseSessionId = (text: string): string | undefined =>
  text
    .split('\0')
    .find(entry => entry.startsWith('OPENCODE_SESSION_ID='))
    ?.slice('OPENCODE_SESSION_ID='.length)
    .match(/^ses_[A-Za-z0-9]+$/)?.[0]

/** A process as a cgroup's census needs it. */
export type ScopeMember = Pick<ProcStat, 'pid' | 'ppid' | 'start'> & { readonly name: string }

/** Its processes' names, most frequent first (ties by name), at most `count`. */
export const scopeNames = (members: ReadonlyArray<ScopeMember>, count = 8): ReadonlyArray<string> =>
  Array.from(
    Map.groupBy(members, member => member.name),
    ([name, list]) => ({
      name,
      count: list.length
    })
  )
    .toSorted((left, right) => right.count - left.count || left.name.localeCompare(right.name))
    .slice(0, count)
    .map(item => item.name)

/** Chrome's names, as the kernel cuts them to 15 characters (`chrome-headless-shell`). */
const browserNames = new Set([
  'chrome',
  'chrome-headless',
  'chromium',
  'chromium-browse',
  'headless_shell'
])

/** A Chrome process (the browser, its renderers, GPU and zygote all carry its name). */
export const isBrowser = (name: string): boolean => browserNames.has(name)

/**
 * How many browsers a cgroup runs: its Chrome processes whose parent is not one, so a browser's
 * renderers and helpers count with it.
 */
export const browserCount = (members: ReadonlyArray<ScopeMember>): number => {
  const browsers = new Set(members.flatMap(member => (isBrowser(member.name) ? [member.pid] : [])))

  return members.filter(member => browsers.has(member.pid) && !browsers.has(member.ppid)).length
}

/** Its processes, the oldest first (by start; ties by pid), to pick the one standing for it. */
export const oldestFirst = <Member extends ScopeMember>(
  members: ReadonlyArray<Member>
): ReadonlyArray<Member> =>
  members.toSorted((left, right) => left.start - right.start || left.pid - right.pid)

/** The part of `/proc/<pid>/stat` a cgroup's census needs. */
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

/** Shells an agent's commands run in (OpenCode's shell tool starts `zsh -c …`). */
const shellNames = new Set(['zsh', 'bash', 'sh', 'dash', 'fish'])

/** Programs that only wait on another: a tree of nothing else does no work of its own. */
const wrapperNames = new Set([...shellNames, 'timeout', 'flock', 'nohup', 'env', 'tee', 'sleep'])

export const isWrapper = (name: string): boolean => wrapperNames.has(name)

/**
 * The process trees agents started inside a service's cgroup, by their root's pid: OpenCode runs
 * its shell tool's commands as children of `opencode serve` (`server`) in its own cgroup, so a
 * command run there without pnpm's scope (`/tmp/loop.sh`) counts as OpenCode. A root is a shell
 * whose parent is the server, or a process whose parent is outside the cgroup (an orphan: a daemon
 * an agent left, reparented to the service manager), the server aside; each process belongs to
 * the root it descends from. Trees of wrappers only (a shell waiting on a pnpm command, which runs
 * in a scope of its own) are left to the service. The rest of the cgroup is the service itself.
 */
export const agentTrees = <Member extends ScopeMember>(
  members: ReadonlyArray<Member>,
  server: number
): ReadonlyMap<number, ReadonlyArray<Member>> => {
  const byPid = new Map(members.map(member => [member.pid, member]))

  const isRoot = (member: Member) =>
    member.pid !== server &&
    ((member.ppid === server && shellNames.has(member.name)) || !byPid.has(member.ppid))

  const rootOf = (member: Member): number | undefined => {
    let current: Member | undefined = member

    for (let step = 0; current !== undefined && step < maxAncestors; step += 1) {
      if (current.pid === server) return undefined

      if (isRoot(current)) return current.pid

      current = byPid.get(current.ppid)
    }

    return undefined
  }

  const trees = new Map<number, Array<Member>>()

  for (const member of members) {
    const root = rootOf(member)

    if (root !== undefined) trees.set(root, [...(trees.get(root) ?? []), member])
  }

  return new Map(
    Array.from(trees).filter(([, tree]) => tree.some(member => !isWrapper(member.name)))
  )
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

/** How far up the parents a folder is looked for. */
export const maxAncestors = 32
