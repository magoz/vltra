import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { readFile, statfs } from 'node:fs/promises'
import { availableParallelism, homedir, hostname } from 'node:os'
import path from 'node:path'
import { Clock, Config, Effect, Layer, Option } from 'effect'
import { ciReading } from '@/lib/services/host/ci'
import {
  agentTrees,
  browserCount,
  cwdPath,
  isWrapper,
  maxAncestors,
  oldestFirst,
  parseBytes,
  parseCgroupPath,
  parseCgroupProcs,
  parseCmdline,
  parseCpuUsage,
  parseLoadAverage,
  parseMemInfo,
  parsePressure,
  parseSessionId,
  parseStat,
  parseStatus,
  parseUptime,
  processName,
  scopeNames
} from '@/lib/services/host/proc'
import type { ProcStat, ScopeMember } from '@/lib/services/host/proc'
import { Host } from '@/lib/services/host/service'
import type {
  CgroupPressure,
  CgroupReading,
  DiskUse,
  ScopeReading,
  ScopeRole,
  ScopesReading
} from '@/lib/services/host/service'
import { serviceFilePath } from '@/lib/services/opencode/config'
import { servicePid } from '@/lib/services/opencode/mapping'
import { launcherRoots } from '@/lib/services/repos/git'

// Linux `/proc` (`loadavg`, `uptime`, `meminfo`, `pressure/*`; per process `stat`, `cmdline`, `cwd`,
// `cgroup`), the cgroup v2 tree (`cpu.stat`, `memory.current`, `memory.swap.current`,
// `memory.pressure`, `cgroup.procs`) and `statfs` of the launcher roots.

/**
 * Clock ticks per second of `/proc/<pid>/stat`'s times. Node cannot ask `sysconf`; every Linux
 * build Vltra runs on (x86-64, arm64) uses 100.
 */
const clockTick = 100

/** The cgroup subtrees walked: users' (agents' commands, services) and the system's (Docker). */
const cgroupTrees = ['user.slice', 'system.slice']

/**
 * How many levels under the root the walk goes: an agent's pnpm scope is 5 down
 * (`/user.slice/user-1000.slice/user@1000.service/app.slice/run-….scope`).
 */
const cgroupDepth = 6

/** More cgroups than this are not looked at. */
const maxCgroups = 1024

/** A cgroup's processes looked at, at most. */
const maxCgroupPids = 256

/** Processes tried, oldest first, for a readable command line. */
const commandTries = 4

/** Processes come and go mid-read, and others' are unreadable: any failure is `fallback`. */
const read = <A>(attempt: () => Promise<A>, fallback: A) =>
  Effect.promise(() => attempt().catch(() => fallback))

const text = (file: string) => read(() => readFile(file, 'utf8'), undefined)

export type HostOptions = {
  readonly ciQueue?: string
  /** `/proc`; tests point it at a sample tree. */
  readonly proc: string
  /** The cgroup v2 root (`/sys/fs/cgroup`); tests point it at a sample tree. */
  readonly cgroup: string
  /** OpenCode's registration file (`service.json`), whose `pid` is its server's. */
  readonly serviceFile: string
  /** A path on the filesystem whose space the summary shows; none: no disk row. */
  readonly disk: string | undefined
  readonly hostname: string
  readonly cores: number
  /** This Vltra's pid. */
  readonly self: number
}

const diskUse = (directory: string) =>
  read(
    () =>
      statfs(directory).then((stats): DiskUse => ({
        total: stats.blocks * stats.bsize,
        used: (stats.blocks - stats.bfree) * stats.bsize,
        available: stats.bavail * stats.bsize
      })),
    undefined
  )

/** A file's text, or undefined (gone, unreadable, another user's). Synchronous: see `readScopes`. */
const textNow = (file: string): string | undefined => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}

const folderNow = (proc: string, pid: number): string | undefined => {
  try {
    return cwdPath(readlinkSync(path.join(proc, String(pid), 'cwd')))
  } catch {
    return undefined
  }
}

const statNow = (proc: string, pid: number): ProcStat | undefined => {
  const content = textNow(path.join(proc, String(pid), 'stat'))

  return content === undefined ? undefined : parseStat(content)
}

/**
 * The cgroups without children under `cgroupTrees` (cgroup v2 keeps processes in those), down to
 * `cgroupDepth`, a level at a time; at most `maxCgroups`.
 */
const leafCgroups = (root: string): ReadonlyArray<string> => {
  const leaves: Array<string> = []
  let level: ReadonlyArray<string> = cgroupTrees.map(name => `/${name}`)

  for (let depth = 1; level.length > 0 && leaves.length < maxCgroups; depth += 1) {
    const next: Array<string> = []

    for (const group of level) {
      let children: ReadonlyArray<string> = []

      try {
        children = readdirSync(path.join(root, group), { withFileTypes: true })
          .filter(entry => entry.isDirectory())
          .map(entry => `${group}/${entry.name}`)
      } catch {
        children = []
      }

      if (children.length === 0 || depth === cgroupDepth) leaves.push(group)
      else next.push(...children)
    }

    level = next.slice(0, Math.max(0, maxCgroups - leaves.length))
  }

  return leaves.slice(0, maxCgroups)
}

/**
 * The folder of `pid` or of its nearest ancestor with a readable one: a sandboxed agent shell's
 * command hides its folder down to the scope's first process; the shell outside it has it. Not past
 * a service manager (`systemd`): an orphan reparented to it says nothing of its folder.
 */
const ancestorFolder = (proc: string, pid: number): string | undefined => {
  let current: number | undefined = pid

  for (let step = 0; current !== undefined && current > 1 && step < maxAncestors; step += 1) {
    const item = statNow(proc, current)

    if (item === undefined || item.comm === 'systemd') return undefined

    const found = folderNow(proc, current)

    if (found !== undefined) return found

    current = item.ppid
  }

  return undefined
}

/**
 * The OpenCode session in the environment of `pid` or of its nearest ancestor with a readable one
 * (a sandboxed command hides its own); not past a service manager (`systemd`).
 */
const ancestorSession = (proc: string, pid: number): string | undefined => {
  let current: number | undefined = pid

  for (let step = 0; current !== undefined && current > 1 && step < maxAncestors; step += 1) {
    const environ = textNow(path.join(proc, String(current), 'environ'))

    if (environ !== undefined) return parseSessionId(environ)

    const item = statNow(proc, current)

    if (item === undefined || item.comm === 'systemd') return undefined

    current = item.ppid
  }

  return undefined
}

/** The first of `members` (oldest first) with a readable command line, and that one. */
const representative = (proc: string, members: ReadonlyArray<ScopeMember>) => {
  for (const member of members.slice(0, commandTries)) {
    const content = textNow(path.join(proc, String(member.pid), 'cmdline'))
    const argv = content === undefined ? [] : parseCmdline(content)

    if (argv.length > 0) return { member, argv }
  }

  return undefined
}

/**
 * What the walk remembers between readings: each process's census fields (a pid seen 10 s ago is
 * the same process: pids wrap after millions), and each cgroup's representative command line and
 * folder by its pid. Only new processes are read in full.
 */
type WalkMemory = {
  readonly members: Map<number, ScopeMember>
  readonly places: Map<string, Place>
  /** CPU ticks of the processes in split cgroups (`splitScope`), by pid. */
  readonly ticks: Map<number, { readonly start: number; readonly ticks: number }>
  /** The CPU time each split part has used since the walk first saw it, µs: its counter. */
  readonly usage: Map<string, number>
  /** Seconds since boot at that walk; a process started after it is new since. */
  readonly uptime: Array<number>
}

const emptyMemory = (): WalkMemory => ({
  members: new Map(),
  places: new Map(),
  ticks: new Map(),
  usage: new Map(),
  uptime: []
})

/** What stands for a cgroup: its oldest process's command line, folder and OpenCode session. */
type Place = {
  readonly argv: ReadonlyArray<string>
  readonly cwd: string | undefined
  readonly session: string | undefined
}

/**
 * OpenCode's (or Vltra's) cgroup split into the service and the process trees agents started in it
 * (`agentTrees`; an orphan's tree only with an agent's session in its environment): each tree a
 * scope of its own (`<cgroup>#<root pid>`, `within` the role), its command the oldest non-wrapper
 * process's (`bash loop.sh`), its folder and session from there (up its ancestors), its CPU the sum
 * of its processes' `stat` ticks since the last walk, its memory their `status` RSS and swap; the
 * service keeps the rest (the cgroup's memory less the trees'). The parts' CPU counters accumulate
 * per-process deltas, so they only grow as `scopeCores` expects.
 */
const splitScope = (
  options: Pick<HostOptions, 'proc' | 'cgroup'>,
  memo: WalkMemory,
  seen: WalkMemory,
  whole: ScopeReading,
  pids: ReadonlyArray<number>,
  uptime: number,
  at: number
): ReadonlyArray<ScopeReading> => {
  const stats = pids.slice(0, maxCgroupPids).flatMap(pid => {
    const item = statNow(options.proc, pid)

    return item === undefined || item.state === 'Z' ? [] : [item]
  })

  const [before] = memo.uptime

  /** CPU µs since the last walk: a process new since then counts whole, one unseen before as 0. */
  const delta = (item: ProcStat) => {
    const previous = memo.ticks.get(item.pid)

    seen.ticks.set(item.pid, { start: item.start, ticks: item.ticks })

    const ticks =
      previous !== undefined && previous.start === item.start
        ? Math.max(0, item.ticks - previous.ticks)
        : before !== undefined && item.start / clockTick >= before
          ? item.ticks
          : 0

    return (ticks * 1e6) / clockTick
  }

  const members = stats.map(item => ({
    pid: item.pid,
    ppid: item.ppid,
    start: item.start,
    name: processName(item.comm),
    usage: delta(item)
  }))

  const counter = (key: string, used: number) => {
    const total = (memo.usage.get(key) ?? 0) + used

    seen.usage.set(key, total)

    return total
  }

  const usageOf = (tree: ReadonlyArray<{ readonly usage: number }>) =>
    tree.reduce((sum, member) => sum + member.usage, 0)

  const [server] = oldestFirst(members)

  const trees: ReadonlyMap<number, ReadonlyArray<(typeof members)[number]>> = server === undefined
    ? new Map()
    : agentTrees(members, server.pid)

  const split = Array.from(trees, ([root, tree]) => {
    const key = `${whole.path}#${root}`
    const working = oldestFirst(tree.filter(member => !isWrapper(member.name)))
    const found = representative(options.proc, working)
    const first = found?.member ?? working[0] ?? tree[0]

    const memory = tree.reduce(
      (sum, member) => {
        const status = textNow(path.join(options.proc, String(member.pid), 'status'))
        const used = status === undefined ? { rss: 0, swap: 0 } : parseStatus(status)

        return { rss: sum.rss + used.rss, swap: sum.swap + used.swap }
      },
      { rss: 0, swap: 0 }
    )

    const rootMember = tree.find(member => member.pid === root)

    const reading: ScopeReading = {
      path: key,
      role: undefined,
      within: whole.role,
      usage: counter(key, usageOf(tree)),
      memory: memory.rss,
      swap: memory.swap,
      pressure: undefined,
      pids: tree.length,
      argv: found?.argv ?? [],
      names: scopeNames(tree),
      browsers: browserCount(tree),
      cwd:
        first === undefined
          ? undefined
          : (folderNow(options.proc, first.pid) ?? ancestorFolder(options.proc, first.ppid)),
      started:
        rootMember === undefined
          ? undefined
          : Math.round(at - (uptime - rootMember.start / clockTick) * 1000),
      session: first === undefined ? undefined : ancestorSession(options.proc, first.pid)
    }

    return { tree, reading, orphan: rootMember?.ppid !== server?.pid }
  })

  // An orphan nobody's session claims (a Chrome helper of OpenCode's browser) stays OpenCode's.
  const kept = split.filter(part => !part.orphan || part.reading.session !== undefined)
  const parts = kept.map(part => part.reading)

  const inTrees = new Set(kept.flatMap(part => part.tree.map(item => item.pid)))
  const rest = members.filter(member => !inTrees.has(member.pid))

  const service: ScopeReading = {
    ...whole,
    usage: counter(whole.path, usageOf(rest)),
    memory: Math.max(0, whole.memory - parts.reduce((sum, part) => sum + part.memory, 0)),
    swap: Math.max(0, whole.swap - parts.reduce((sum, part) => sum + part.swap, 0)),
    pids: rest.length,
    names: scopeNames(rest),
    browsers: browserCount(rest)
  }

  return [service, ...parts]
}

/** One leaf: none when it holds no process (or went away). */
const readScope = (
  options: Pick<HostOptions, 'proc' | 'cgroup'>,
  memo: WalkMemory,
  seen: WalkMemory,
  group: string,
  roles: ReadonlyMap<string, ScopeRole>,
  uptime: number,
  at: number
): ReadonlyArray<ScopeReading> => {
  const file = (name: string) => textNow(path.join(options.cgroup, group, name))
  const procs = file('cgroup.procs')
  const pids = procs === undefined ? [] : parseCgroupProcs(procs)

  if (pids.length === 0) return []

  const cpu = file('cpu.stat')
  const memory = file('memory.current')
  const swap = file('memory.swap.current')
  const pressure = file('memory.pressure')

  const members = pids.slice(0, maxCgroupPids).flatMap((pid): ReadonlyArray<ScopeMember> => {
    const known = memo.members.get(pid)

    if (known !== undefined) {
      seen.members.set(pid, known)

      return [known]
    }

    const item = statNow(options.proc, pid)

    if (item === undefined || item.state === 'Z') return []

    const member = {
      pid: item.pid,
      ppid: item.ppid,
      start: item.start,
      name: processName(item.comm)
    }

    seen.members.set(pid, member)

    return [member]
  })

  const oldest = oldestFirst(members)

  const remembered =
    oldest[0] === undefined ? undefined : memo.places.get(`${group}:${oldest[0].pid}`)

  const found = remembered === undefined ? representative(options.proc, oldest) : undefined
  const first = found?.member ?? oldest[0]

  const cwd =
    remembered !== undefined
      ? remembered.cwd
      : first === undefined
        ? undefined
        : (folderNow(options.proc, first.pid) ??
          (first.ppid > 1 ? ancestorFolder(options.proc, first.ppid) : undefined))

  const argv = remembered?.argv ?? found?.argv ?? []

  const session =
    remembered !== undefined
      ? remembered.session
      : first === undefined
        ? undefined
        : ancestorSession(options.proc, first.pid)

  if (oldest[0] !== undefined) {
    seen.places.set(`${group}:${oldest[0].pid}`, { argv, cwd, session })
  }

  const reading: ScopeReading = {
    path: group,
    role: roles.get(group),
    within: undefined,
    usage: (cpu === undefined ? undefined : parseCpuUsage(cpu)) ?? 0,
    memory: (memory === undefined ? undefined : parseBytes(memory)) ?? 0,
    swap: (swap === undefined ? undefined : parseBytes(swap)) ?? 0,
    pressure: pressure === undefined ? undefined : parsePressure(pressure)?.some,
    pids: pids.length,
    argv,
    names: scopeNames(members),
    browsers: browserCount(members),
    cwd,
    started:
      first === undefined ? undefined : Math.round(at - (uptime - first.start / clockTick) * 1000),
    session
  }

  return reading.role === undefined
    ? [reading]
    : splitScope(options, memo, seen, reading, pids, uptime, at)
}

/**
 * Every leaf cgroup under `user.slice` and `system.slice` with its counters and the process that
 * stands for it. Synchronous on purpose: a few hundred small reads of kernel files (procfs, cgroupfs
 * answer from memory) take a few ms this way, against 100+ ms through the promise API's thread
 * pool; bounded by `maxCgroups` and `maxCgroupPids`. None without a cgroup v2 tree.
 */
const readScopes = (
  options: Pick<HostOptions, 'proc' | 'cgroup'>,
  memo: WalkMemory,
  roles: ReadonlyMap<string, ScopeRole>,
  at: number
): Option.Option<ScopesReading> => {
  const seen = emptyMemory()

  const uptimeText = textNow(path.join(options.proc, 'uptime'))
  const uptime = (uptimeText === undefined ? undefined : parseUptime(uptimeText)) ?? 0
  const rootCpu = textNow(path.join(options.cgroup, 'cpu.stat'))
  const usage = rootCpu === undefined ? undefined : parseCpuUsage(rootCpu)

  const scopes = leafCgroups(options.cgroup).flatMap(group =>
    readScope(options, memo, seen, group, roles, uptime, at)
  )

  // Only what is still there is remembered.
  memo.members.clear()
  memo.places.clear()
  memo.ticks.clear()
  memo.usage.clear()
  seen.members.forEach((member, pid) => memo.members.set(pid, member))
  seen.places.forEach((place, key) => memo.places.set(key, place))
  seen.ticks.forEach((ticks, pid) => memo.ticks.set(pid, ticks))
  seen.usage.forEach((used, key) => memo.usage.set(key, used))
  memo.uptime.splice(0, memo.uptime.length, uptime)

  // No tree at all (no cgroup v2 here).
  if (scopes.length === 0 && usage === undefined) return Option.none()

  return Option.some({ at, usage, scopes })
}

export const makeHost = (options: HostOptions) =>
  Effect.gen(function* () {
    const readCi = ciReading()
    const proc = (...parts: ReadonlyArray<string>) => path.join(options.proc, ...parts)
    const cgroupFile = (group: string, file: string) => path.join(options.cgroup, group, file)
    const memo = emptyMemory()

    const cgroupPressure = (group: string) =>
      Effect.map(text(cgroupFile(group, 'memory.pressure')), content => {
        const memory = content === undefined ? undefined : parsePressure(content)

        const pressure: CgroupPressure | undefined =
          memory === undefined ? undefined : { path: group, memory }

        return pressure
      })

    /** The cgroup of `pid`. */
    const cgroupOf = (pid: number | undefined) =>
      pid === undefined
        ? Effect.succeed(undefined)
        : Effect.map(text(proc(String(pid), 'cgroup')), content =>
            content === undefined ? undefined : parseCgroupPath(content)
          )

    const pressureOf = (pid: number | undefined) =>
      Effect.flatMap(cgroupOf(pid), group =>
        group === undefined ? Effect.succeed(undefined) : cgroupPressure(group)
      )

    const openCodePid = Effect.map(text(options.serviceFile), content =>
      content === undefined ? undefined : servicePid(content)
    )

    const cgroups = Effect.gen(function* () {
      const [opencode, vltra] = yield* Effect.all(
        [Effect.flatMap(openCodePid, pressureOf), pressureOf(options.self)],
        { concurrency: 'unbounded' }
      )

      if (opencode === undefined && vltra === undefined) return undefined

      const reading: CgroupReading = { opencode, vltra }

      return reading
    })

    const reading = Effect.gen(function* () {
      const [load, uptime, memory, cpu, pressure, groups, disk] = yield* Effect.all(
        [
          text(proc('loadavg')),
          text(proc('uptime')),
          text(proc('meminfo')),
          text(proc('pressure', 'cpu')),
          text(proc('pressure', 'memory')),
          cgroups,
          options.disk === undefined ? Effect.succeed(undefined) : diskUse(options.disk)
        ],
        { concurrency: 'unbounded' }
      )

      const average = load === undefined ? undefined : parseLoadAverage(load)

      if (average === undefined) return Option.none()

      return Option.some({
        hostname: options.hostname,
        cores: options.cores,
        uptime: (uptime === undefined ? undefined : parseUptime(uptime)) ?? 0,
        load: average,
        memory: memory === undefined ? undefined : parseMemInfo(memory),
        cpuPressure: cpu === undefined ? undefined : parsePressure(cpu),
        memoryPressure: pressure === undefined ? undefined : parsePressure(pressure),
        cgroups: groups,
        disk
      })
    })

    const scopes = Effect.gen(function* () {
      const [opencode, vltra] = yield* Effect.all(
        [Effect.flatMap(openCodePid, cgroupOf), cgroupOf(options.self)],
        { concurrency: 'unbounded' }
      )

      const at = yield* Clock.currentTimeMillis

      // Vltra last: run by hand, it may share a cgroup with nothing of OpenCode's.
      const roles = new Map<string, ScopeRole>(
        [
          ...(opencode === undefined ? [] : [[opencode, 'opencode'] as const]),
          ...(vltra === undefined ? [] : [[vltra, 'vltra'] as const])
        ].filter(([group]) => group !== '/')
      )

      const sample = yield* Effect.sync(() => readScopes(options, memo, roles, at))

      if (options.ciQueue === undefined || Option.isNone(sample)) return sample

      const ci = readCi(yield* text(options.ciQueue), at)

      return Option.some({ ...sample.value, ci })
    })

    return Host.of({ reading, scopes })
  })

const HomeDirectory = Config.String('HOME').pipe(Config.withDefault(homedir()))

/**
 * The live machine: `/proc`, `/sys/fs/cgroup`, OpenCode's service file (`OPENCODE_SERVICE_FILE`,
 * else `$XDG_STATE_HOME/opencode/service.json`), the first launcher root's filesystem
 * (`VLTRA_LAUNCHER_ROOTS`, as the launcher reads it), `os.availableParallelism` cores.
 */
export const HostLive = Layer.effect(
  Host,
  Effect.gen(function* () {
    const configured = yield* Config.option(Config.String('VLTRA_LAUNCHER_ROOTS'))
    const home = yield* HomeDirectory

    const runtime = yield* Config.String('XDG_RUNTIME_DIR').pipe(
      Config.withDefault(`/run/user/${process.getuid?.() ?? 0}`)
    )

    return yield* makeHost({
      proc: '/proc',
      ciQueue: path.join(runtime, 'box-listener', 'queue.json'),
      cgroup: '/sys/fs/cgroup',
      serviceFile: yield* serviceFilePath,
      disk: launcherRoots(configured, home)[0],
      hostname: hostname(),
      cores: availableParallelism(),
      self: process.pid
    })
  }).pipe(Effect.orDie)
)
