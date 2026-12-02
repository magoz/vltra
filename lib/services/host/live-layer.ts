import { readdir, readFile, readlink, statfs } from 'node:fs/promises'
import { availableParallelism, homedir, hostname } from 'node:os'
import path from 'node:path'
import { Clock, Config, Duration, Effect, Layer, Option, Ref, Semaphore } from 'effect'
import {
  coresUsed,
  cwdPath,
  inheritedFolders,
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
import type { DiskUse, ProcessUsage } from '@/lib/services/host/service'
import { launcherRoots } from '@/lib/services/repos/git'

// Linux `/proc` (the summary: `loadavg`, `uptime`, `meminfo`, `pressure/*`; the heaviest:
// `<pid>/stat`, `status`, `cwd`, OpenCode's `cmdline`) and `statfs` of the launcher roots.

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

    const reading = Effect.gen(function* () {
      const [load, uptime, memory, cpu, pressure, disk] = yield* Effect.all(
        [
          text(proc('loadavg')),
          text(proc('uptime')),
          text(proc('meminfo')),
          text(proc('pressure', 'cpu')),
          text(proc('pressure', 'memory')),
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
      const uptimeText = yield* text(proc('uptime'))
      const uptime = (uptimeText === undefined ? undefined : parseUptime(uptimeText)) ?? 0

      yield* Ref.set(previous, ticksOf(stats, at))

      // Zombies have exited: their CPU time is spent, their memory freed.
      const live = stats.filter(
        (item): item is ProcStat => item !== undefined && item.state !== 'Z'
      )

      const walked = (yield* Effect.forEach(live, item => usage(item, before, at, uptime), {
        concurrency
      })).filter(item => item !== undefined)

      const folders = inheritedFolders(walked)

      const processes = walked.map(({ ppid: _parent, ...item }): ProcessUsage => ({
        ...item,
        cwd: folders.get(item.pid)
      }))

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

    return Host.of({ reading, processes })
  })

const HomeDirectory = Config.string('HOME').pipe(Config.withDefault(homedir()))

/**
 * The live machine: `/proc`, the first launcher root's filesystem (`VLTRA_LAUNCHER_ROOTS`, as the
 * launcher reads it), `os.availableParallelism` cores.
 */
export const HostLive = Layer.effect(
  Host,
  Effect.gen(function* () {
    const configured = yield* Config.option(Config.string('VLTRA_LAUNCHER_ROOTS'))
    const home = yield* HomeDirectory

    return yield* makeHost({
      proc: '/proc',
      disk: launcherRoots(configured, home)[0],
      hostname: hostname(),
      cores: availableParallelism(),
      self: process.pid
    })
  }).pipe(Effect.orDie)
)
