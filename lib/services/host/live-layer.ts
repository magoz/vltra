import { readdir, readFile, readlink, statfs } from 'node:fs/promises'
import { availableParallelism, homedir, hostname } from 'node:os'
import path from 'node:path'
import { Clock, Config, Duration, Effect, Layer, Option, Ref, Semaphore } from 'effect'
import {
  busiestCgroup,
  coresUsed,
  cwdPath,
  inheritedFolders,
  maxAncestors,
  parseCgroupPath,
  parseCgroupProcs,
  parseLoadAverage,
  parseMemInfo,
  parsePressure,
  parseStat,
  parseStatus,
  parseUptime,
  processName
} from '@/lib/services/host/proc'
import type { ProcStat } from '@/lib/services/host/proc'
import { Host } from '@/lib/services/host/service'
import type {
  CgroupPressure,
  CgroupReading,
  DiskUse,
  HostOperations,
  ProcessUsage
} from '@/lib/services/host/service'
import { serviceFilePath } from '@/lib/services/opencode/config'
import { servicePid } from '@/lib/services/opencode/mapping'
import { launcherRoots } from '@/lib/services/repos/git'

// Linux `/proc` (the summary: `loadavg`, `uptime`, `meminfo`, `pressure/*`, OpenCode's and
// Vltra's `<pid>/cgroup`; the heaviest: `<pid>/stat`, `status`, `cwd`, OpenCode's `cmdline`), the
// cgroup v2 tree (`memory.pressure`, `cgroup.procs`) and `statfs` of the launcher roots.

/**
 * Clock ticks per second of `/proc/<pid>/stat`'s CPU times. Node cannot ask `sysconf`; every
 * Linux build Vltra runs on (x86-64, arm64) uses 100.
 */
const clockTick = 100

/** More processes than this are not looked at: a fork bomb must not stall the request. */
const maxProcesses = 4096

/** Processes read at once. */
const concurrency = 64

/** The whole walk gives up after this (a stuck `/proc` read, a huge machine). */
const walkTimeout = Duration.seconds(5)

/** Without a sample this recent to compare with, the walk samples twice this far apart. */
const sampleGap = 500

/** A previous sample older than this says little about now; take a fresh pair. */
const sampleMaxAge = 60_000

/** Asked again this soon (the desktop and phone panel together), the last answer stands. */
const reuseWithin = 1000

/** The cgroup subtrees searched for the one waiting most on memory: users' and services'. */
const cgroupTrees = ['user.slice', 'system.slice']

/**
 * How many levels under the root the search goes: an agent's pnpm scope is 5 down
 * (`/user.slice/user-1000.slice/user@1000.service/app.slice/run-….scope`).
 */
const cgroupDepth = 6

/** More cgroups than this are not looked at. */
const maxCgroups = 1024

/** A cgroup's processes looked at, at most. */
const maxCgroupPids = 256

/** Processes come and go mid-read, and others' are unreadable: any failure is `fallback`. */
const read = <A>(attempt: () => Promise<A>, fallback: A) =>
  Effect.promise(() => attempt().catch(() => fallback))

const text = (file: string) => read(() => readFile(file, 'utf8'), undefined)

/** CPU ticks per process at one moment; `start` tells a reused pid apart. */
type Sample = {
  readonly at: number
  readonly ticks: ReadonlyMap<number, { readonly ticks: number; readonly start: number }>
}

type Answer = { readonly at: number; readonly processes: ReadonlyArray<ProcessUsage> }

export type HostOptions = {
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

export const makeHost = (options: HostOptions) =>
  Effect.gen(function* () {
    const proc = (...parts: ReadonlyArray<string>) => path.join(options.proc, ...parts)
    const previous = yield* Ref.make<Sample | undefined>(undefined)
    const last = yield* Ref.make<Answer | undefined>(undefined)
    const walking = yield* Semaphore.make(1)

    const cgroupFile = (group: string, file: string) => path.join(options.cgroup, group, file)

    const cgroupPressure = (group: string) =>
      Effect.map(text(cgroupFile(group, 'memory.pressure')), content => {
        const memory = content === undefined ? undefined : parsePressure(content)

        const pressure: CgroupPressure | undefined =
          memory === undefined ? undefined : { path: group, memory }

        return pressure
      })

    /** The memory pressure of `pid`'s cgroup. */
    const pressureOf = (pid: number | undefined) =>
      Effect.gen(function* () {
        if (pid === undefined) return undefined

        const content = yield* text(proc(String(pid), 'cgroup'))
        const group = content === undefined ? undefined : parseCgroupPath(content)

        return group === undefined ? undefined : yield* cgroupPressure(group)
      })

    const openCodePid = Effect.map(text(options.serviceFile), content =>
      content === undefined ? undefined : servicePid(content)
    )

    const subgroups = (group: string) =>
      read(
        () =>
          readdir(path.join(options.cgroup, group), { withFileTypes: true }).then(entries =>
            entries.filter(entry => entry.isDirectory()).map(entry => `${group}/${entry.name}`)
          ),
        []
      )

    /**
     * The cgroups without children under `cgroupTrees` (cgroup v2 keeps processes in those), down
     * to `cgroupDepth`, a level at a time; at most `maxCgroups`.
     */
    const leafCgroups = Effect.gen(function* () {
      const leaves: Array<string> = []
      let level: ReadonlyArray<string> = cgroupTrees.map(name => `/${name}`)

      for (let depth = 1; level.length > 0 && leaves.length < maxCgroups; depth += 1) {
        const listed = yield* Effect.forEach(
          level,
          group => Effect.map(subgroups(group), children => ({ group, children })),
          { concurrency }
        )

        const next: Array<string> = []

        for (const { group, children } of listed) {
          if (children.length === 0 || depth === cgroupDepth) leaves.push(group)
          else next.push(...children)
        }

        level = next.slice(0, Math.max(0, maxCgroups - leaves.length))
      }

      return leaves.slice(0, maxCgroups)
    })

    const cgroups = Effect.gen(function* () {
      const [opencode, vltra, leaves] = yield* Effect.all(
        [Effect.flatMap(openCodePid, pressureOf), pressureOf(options.self), leafCgroups],
        { concurrency: 'unbounded' }
      )

      const pressures = (yield* Effect.forEach(leaves, cgroupPressure, { concurrency })).filter(
        item => item !== undefined
      )

      const owners = new Set([opencode?.path, vltra?.path].filter(item => item !== undefined))
      const top = busiestCgroup(pressures, owners)

      const procs =
        top === undefined ? undefined : yield* text(cgroupFile(top.path, 'cgroup.procs'))

      const busiest =
        top === undefined
          ? undefined
          : {
              ...top,
              pids: (procs === undefined ? [] : parseCgroupProcs(procs)).slice(0, maxCgroupPids)
            }

      if (opencode === undefined && vltra === undefined && busiest === undefined) return undefined

      const reading: CgroupReading = { opencode, vltra, busiest }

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

    const pids = read(
      () =>
        readdir(options.proc).then(names =>
          names
            .filter(name => /^\d+$/.test(name))
            .toSorted((left, right) => Number(left) - Number(right))
            .slice(0, maxProcesses)
        ),
      undefined
    )

    const stat = (pid: string) =>
      Effect.map(text(proc(pid, 'stat')), content =>
        content === undefined ? undefined : parseStat(content)
      )

    const ticksOf = (stats: ReadonlyArray<ProcStat | undefined>, at: number): Sample => ({
      at,
      ticks: new Map(
        stats.flatMap(item =>
          item === undefined ? [] : [[item.pid, { ticks: item.ticks, start: item.start }] as const]
        )
      )
    })

    /** Whether the process is OpenCode's server (`opencode serve`), not a TUI or `run`. */
    const isOpenCodeServer = (pid: string) =>
      Effect.map(text(proc(pid, 'cmdline')), argv => argv?.split('\0')[1] === 'serve')

    const usage = (item: ProcStat, before: Sample, at: number, uptime: number) =>
      Effect.gen(function* () {
        const pid = String(item.pid)
        const name = processName(item.comm)

        const [status, link, server] = yield* Effect.all(
          [
            text(proc(pid, 'status')),
            read(() => readlink(proc(pid, 'cwd')), undefined),
            name === 'opencode' ? isOpenCodeServer(pid) : Effect.succeed(false)
          ],
          { concurrency: 'unbounded' }
        )

        // Gone since its stat was read: nothing to show.
        if (status === undefined) return undefined

        const memory = parseStatus(status)
        const earlier = before.ticks.get(item.pid)

        // Not in the previous sample (started since): its average over its life, at least half a
        // second of it, so a process a tick old does not read as a whole core.
        const cores =
          earlier !== undefined && earlier.start === item.start
            ? coresUsed({
                before: earlier.ticks,
                after: item.ticks,
                seconds: (at - before.at) / 1000,
                tick: clockTick
              })
            : coresUsed({
                before: 0,
                after: item.ticks,
                seconds: Math.max(sampleGap / 1000, uptime - item.start / clockTick),
                tick: clockTick
              })

        const usage: ProcessUsage & { readonly ppid: number } = {
          pid: item.pid,
          ppid: item.ppid,
          name,
          cwd: link === undefined ? undefined : cwdPath(link),
          cores,
          memory: memory.rss + memory.swap,
          role: item.pid === options.self ? 'vltra' : server ? 'opencode' : undefined
        }

        return usage
      })

    /** Each live process read (zombies have exited: their CPU spent, their memory freed). */
    const usages = (stats: ReadonlyArray<ProcStat | undefined>, before: Sample, at: number) =>
      Effect.gen(function* () {
        const uptimeText = yield* text(proc('uptime'))
        const uptime = (uptimeText === undefined ? undefined : parseUptime(uptimeText)) ?? 0

        const live = stats.filter(
          (item): item is ProcStat => item !== undefined && item.state !== 'Z'
        )

        const walked = (yield* Effect.forEach(live, item => usage(item, before, at, uptime), {
          concurrency
        })).filter(item => item !== undefined)

        const folders = inheritedFolders(walked)

        return walked.map(({ ppid: _parent, ...item }): ProcessUsage => ({
          ...item,
          cwd: folders.get(item.pid)
        }))
      })

    const walk = Effect.gen(function* () {
      const listed = yield* pids

      if (listed === undefined) return Option.none()

      const recent = yield* Ref.get(previous)
      const started = yield* Clock.currentTimeMillis

      // Without a recent sample, take one now and compare with another a moment later.
      const before =
        recent !== undefined && started - recent.at <= sampleMaxAge
          ? recent
          : yield* Effect.gen(function* () {
              const sample = ticksOf(
                yield* Effect.forEach(listed, stat, { concurrency }),
                yield* Clock.currentTimeMillis
              )

              yield* Effect.sleep(Duration.millis(sampleGap))

              return sample
            })

      const at = yield* Clock.currentTimeMillis
      const stats = yield* Effect.forEach(listed, stat, { concurrency })

      yield* Ref.set(previous, ticksOf(stats, at))

      const processes = yield* usages(stats, before, at)

      yield* Ref.set(last, { at, processes })

      return Option.some(processes)
    })

    const processes = walking.withPermits(1)(
      Effect.gen(function* () {
        const answer = yield* Ref.get(last)
        const now = yield* Clock.currentTimeMillis

        if (answer !== undefined && now - answer.at < reuseWithin) {
          return Option.some(answer.processes)
        }

        return yield* walk.pipe(
          Effect.timeoutOrElse({ duration: walkTimeout, orElse: () => Effect.succeedNone })
        )
      })
    )

    /** The folder of `pid` or of its nearest ancestor with a readable one. */
    const ancestorFolder = (pid: number | undefined) =>
      Effect.gen(function* () {
        let current = pid

        for (let step = 0; current !== undefined && current > 1 && step < maxAncestors; step += 1) {
          const link = yield* read(() => readlink(proc(String(current), 'cwd')), undefined)

          if (link !== undefined) return cwdPath(link)

          current = (yield* stat(String(current)))?.ppid
        }

        return undefined
      })

    const processesOf: HostOperations['processesOf'] = pids =>
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis

        const stats = yield* Effect.forEach(pids.slice(0, maxCgroupPids).map(String), stat, {
          concurrency
        })

        // No earlier sample: each one's CPU over its life.
        const members = yield* usages(stats, { at, ticks: new Map() }, at)

        const parents = new Map(
          stats.flatMap(item => (item === undefined ? [] : [[item.pid, item.ppid] as const]))
        )

        // A sandboxed agent shell's command hides its folder all the way to the scope's first
        // process: that one's nearest ancestor outside the cgroup (the shell, in OpenCode's) has it.
        const outside = yield* Effect.forEach(
          members.filter(
            item => item.cwd === undefined && !parents.has(parents.get(item.pid) ?? 0)
          ),
          item =>
            Effect.map(
              ancestorFolder(parents.get(item.pid)),
              (cwd): [number, string | undefined] => [item.pid, cwd]
            ),
          { concurrency }
        )

        const found = new Map(outside)

        const folders = inheritedFolders(
          members.map(item => ({
            pid: item.pid,
            ppid: parents.get(item.pid) ?? 0,
            cwd: item.cwd ?? found.get(item.pid)
          }))
        )

        return members.map(item => ({ ...item, cwd: folders.get(item.pid) }))
      })

    return Host.of({ reading, processes, processesOf })
  })

const HomeDirectory = Config.string('HOME').pipe(Config.withDefault(homedir()))

/**
 * The live machine: `/proc`, `/sys/fs/cgroup`, OpenCode's service file (`OPENCODE_SERVICE_FILE`,
 * else `$XDG_STATE_HOME/opencode/service.json`), the first launcher root's filesystem (`VLTRA_LAUNCHER_ROOTS`, as the
 * launcher reads it), `os.availableParallelism` cores.
 */
export const HostLive = Layer.effect(
  Host,
  Effect.gen(function* () {
    const configured = yield* Config.option(Config.string('VLTRA_LAUNCHER_ROOTS'))
    const home = yield* HomeDirectory

    return yield* makeHost({
      proc: '/proc',
      cgroup: '/sys/fs/cgroup',
      serviceFile: yield* serviceFilePath,
      disk: launcherRoots(configured, home)[0],
      hostname: hostname(),
      cores: availableParallelism(),
      self: process.pid
    })
  }).pipe(Effect.orDie)
)
