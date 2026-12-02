// @vitest-environment node
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'
import { makeHost } from '@/lib/services/host/live-layer'

// A sample `/proc` in a temp folder: the service reads it as it would the kernel's.

let root = ''

const proc = () => path.join(root, 'proc')

const write = async (file: string, content: string) => {
  await mkdir(path.dirname(path.join(proc(), file)), { recursive: true })
  await writeFile(path.join(proc(), file), content)
}

/** A `/proc/<pid>/stat` line with `ticks` of user time, the start `start` and the parent `ppid`. */
const statLine = (pid: number, comm: string, ticks: number, start = 1000, state = 'S', ppid = 1) =>
  `${pid} (${comm}) ${state} ${ppid} 1 1 0 -1 0 0 0 0 0 ${ticks} 0 0 0 20 0 1 0 ${start} 0 0\n`

const addProcess = async (input: {
  readonly pid: number
  readonly comm: string
  readonly ticks: number
  readonly rssKb: number
  readonly swapKb?: number
  readonly cwd?: string
  readonly argv?: ReadonlyArray<string>
}) => {
  await write(`${input.pid}/stat`, statLine(input.pid, input.comm, input.ticks))
  await write(
    `${input.pid}/status`,
    `Name:\t${input.comm}\nVmRSS:\t${input.rssKb} kB\nVmSwap:\t${input.swapKb ?? 0} kB\n`
  )

  if (input.argv !== undefined) await write(`${input.pid}/cmdline`, `${input.argv.join('\0')}\0`)

  if (input.cwd !== undefined) {
    await mkdir(input.cwd, { recursive: true })
    await symlink(input.cwd, path.join(proc(), String(input.pid), 'cwd'))
  }
}

const options = () => ({
  proc: proc(),
  cgroup: path.join(root, 'cgroup'),
  serviceFile: path.join(root, 'state', 'opencode', 'service.json'),
  disk: root,
  hostname: 'box',
  cores: 32,
  self: 300
})

/** Writes a file of the sample cgroup tree. */
const writeCgroup = async (file: string, content: string) => {
  const target = path.join(root, 'cgroup', file)

  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
}

const memoryPressure = (avg10: number, avg60: number) =>
  `some avg10=${avg10.toFixed(2)} avg60=${avg60.toFixed(2)} avg300=0.00 total=1\nfull avg10=${avg10.toFixed(2)} avg60=${avg60.toFixed(2)} avg300=0.00 total=1\n`

const user = '/user.slice/user-1000.slice/user@1000.service'

const opencodeGroup = `${user}/session.slice/opencode.service`

const vltraGroup = `${user}/session.slice/vltra.service`

const hungryGroup = `${user}/app.slice/run-p2526743-i140822034.scope`

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'vltra-host-'))
  await mkdir(proc())
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('HostLive reading', () => {
  it.effect('reads load, uptime, memory, pressure and the disk', () =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        await write('loadavg', '29.60 22.70 18.40 7/8370 1642482\n')
        await write('uptime', '2764800.00 1.00\n')
        await write(
          'meminfo',
          'MemTotal: 1048576 kB\nMemAvailable: 524288 kB\nSwapTotal: 2097152 kB\nSwapFree: 524288 kB\n'
        )
        await write('pressure/cpu', 'some avg10=12.00 avg60=10.00 avg300=9.00 total=1\n')
        await write(
          'pressure/memory',
          'some avg10=11.00 avg60=10.20 avg300=1.00 total=1\nfull avg10=9.00 avg60=8.00 avg300=1.00 total=1\n'
        )
      })

      const host = yield* makeHost(options())
      const reading = Option.getOrUndefined(yield* host.reading)

      expect(reading).toMatchObject({
        hostname: 'box',
        cores: 32,
        uptime: 2764800,
        load: { one: 29.6, five: 22.7, fifteen: 18.4 },
        memory: { total: 2 ** 30, available: 2 ** 29, swapTotal: 2 ** 31, swapFree: 2 ** 29 },
        cpuPressure: { some: { avg10: 12, avg60: 10 }, full: undefined },
        memoryPressure: { some: { avg10: 11, avg60: 10.2 }, full: { avg10: 9, avg60: 8 } }
      })
      expect(reading?.disk?.total).toBeGreaterThan(0)
    })
  )

  it.effect('leaves out what the kernel lacks (no PSI, no meminfo)', () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => write('loadavg', '1.00 1.00 1.00 1/10 5\n'))

      const host = yield* makeHost({ ...options(), disk: undefined })

      expect(Option.getOrUndefined(yield* host.reading)).toMatchObject({
        load: { one: 1, five: 1, fifteen: 1 },
        memory: undefined,
        cpuPressure: undefined,
        memoryPressure: undefined,
        cgroups: undefined,
        disk: undefined
      })
    })
  )

  it.effect(
    "reads OpenCode's and Vltra's cgroups, and the other one waiting most on memory with its pids",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          await write('loadavg', '1.00 1.00 1.00 1/10 5\n')
          await write('200/cgroup', `0::${opencodeGroup}\n`)
          await write('300/cgroup', `0::${vltraGroup}\n`)
          await mkdir(path.join(root, 'state', 'opencode'), { recursive: true })
          await writeFile(
            options().serviceFile,
            JSON.stringify({ url: 'http://127.0.0.1:49374', pid: 200 })
          )

          // Parents sum their children's stalls: never the one named.
          await writeCgroup('user.slice/memory.pressure', memoryPressure(11, 11))
          await writeCgroup(`${user}/app.slice/memory.pressure`, memoryPressure(11, 11))
          await writeCgroup(`${opencodeGroup}/memory.pressure`, memoryPressure(40, 7))
          await writeCgroup(`${vltraGroup}/memory.pressure`, memoryPressure(0.5, 0.2))
          await writeCgroup(`${hungryGroup}/memory.pressure`, memoryPressure(16, 10))
          await writeCgroup(`${hungryGroup}/cgroup.procs`, '100\n101\n')
          await writeCgroup(`${user}/app.slice/run-b.scope/memory.pressure`, memoryPressure(3, 2))
          await writeCgroup('system.slice/docker.service/memory.pressure', memoryPressure(1, 1))
          // Past the depth searched: its folder at the last level counts as the leaf.
          await writeCgroup(
            `${user}/app.slice/run-c.scope/a/b/memory.pressure`,
            memoryPressure(90, 90)
          )
          await writeCgroup(`${user}/app.slice/run-c.scope/memory.pressure`, memoryPressure(2, 2))
        })

        const host = yield* makeHost(options())
        const reading = Option.getOrUndefined(yield* host.reading)

        expect(reading?.cgroups).toEqual({
          opencode: {
            path: opencodeGroup,
            memory: { some: { avg10: 40, avg60: 7 }, full: { avg10: 40, avg60: 7 } }
          },
          vltra: {
            path: vltraGroup,
            memory: { some: { avg10: 0.5, avg60: 0.2 }, full: { avg10: 0.5, avg60: 0.2 } }
          },
          busiest: {
            path: hungryGroup,
            memory: { some: { avg10: 16, avg60: 10 }, full: { avg10: 16, avg60: 10 } },
            pids: [100, 101]
          }
        })
      })
  )

  it.effect("falls back to Vltra's cgroup alone without OpenCode's service file", () =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        await write('loadavg', '1.00 1.00 1.00 1/10 5\n')
        await write('300/cgroup', `0::${vltraGroup}\n`)
        await writeCgroup(`${vltraGroup}/memory.pressure`, memoryPressure(0, 0))
      })

      const host = yield* makeHost(options())

      expect(Option.getOrUndefined(yield* host.reading)?.cgroups).toEqual({
        opencode: undefined,
        vltra: {
          path: vltraGroup,
          memory: { some: { avg10: 0, avg60: 0 }, full: { avg10: 0, avg60: 0 } }
        },
        busiest: undefined
      })
    })
  )

  it.effect('is unavailable without /proc/loadavg (not Linux)', () =>
    Effect.gen(function* () {
      const host = yield* makeHost(options())

      expect(Option.isNone(yield* host.reading)).toBe(true)
    })
  )
})

describe('HostLive processes', () => {
  it.live(
    'reads each process: name, folder, memory with swap, role; CPU from the previous call',
    () =>
      Effect.gen(function* () {
        const worktree = path.join(root, 'repos', 'o-o-fix')

        yield* Effect.promise(async () => {
          await write('uptime', '1000.00 1.00\n')
          await addProcess({
            pid: 100,
            comm: 'everystate',
            ticks: 5000,
            rssKb: 1024,
            swapKb: 1024,
            cwd: worktree
          })
          await addProcess({
            pid: 200,
            comm: 'opencode',
            ticks: 10,
            rssKb: 2048,
            argv: ['opencode', 'serve', '--service']
          })
          await addProcess({ pid: 201, comm: 'opencode', ticks: 10, rssKb: 10, argv: ['opencode'] })
          await addProcess({ pid: 300, comm: 'next-server (v1', ticks: 10, rssKb: 4096 })
          await write('self', 'not a process')
        })

        const host = yield* makeHost(options())
        const first = Option.getOrThrow(yield* host.processes)

        expect(first.map(item => [item.pid, item.name, item.role, item.memory])).toEqual([
          [100, 'everystate', undefined, 2 * 2 ** 20],
          [200, 'opencode', 'opencode', 2 * 2 ** 20],
          [201, 'opencode', undefined, 10 * 2 ** 10],
          [300, 'next-server', 'vltra', 4 * 2 ** 20]
        ])
        expect(first.find(item => item.pid === 100)?.cwd).toBe(worktree)
        expect(first.find(item => item.pid === 200)?.cwd).toBeUndefined()
        // Nothing ran between the two samples a moment apart.
        expect(first.map(item => item.cores)).toEqual([0, 0, 0, 0])

        // A second later, everystate has used 2 CPU seconds: about two cores.
        yield* Effect.sleep('1100 millis')
        yield* Effect.promise(() => write('100/stat', statLine(100, 'everystate', 5200)))

        const second = Option.getOrThrow(yield* host.processes)
        const cores = second.find(item => item.pid === 100)?.cores ?? 0

        expect(cores).toBeGreaterThan(1.5)
        expect(cores).toBeLessThanOrEqual(2)
      }),
    10_000
  )

  it.live('skips zombies and processes gone since their stat was read', () =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        await addProcess({ pid: 100, comm: 'sh', ticks: 1, rssKb: 1 })
        await write('101/stat', statLine(101, 'everystate', 900, 1000, 'Z'))
        await write('101/status', 'Name:\teverystate\nState:\tZ (zombie)\n')
        await write('102/stat', statLine(102, 'everystate', 900))
      })

      const host = yield* makeHost(options())

      expect(Option.getOrThrow(yield* host.processes).map(item => item.pid)).toEqual([100])
    })
  )

  it.live('answers a second ask within a second with the same list (no second walk)', () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => addProcess({ pid: 100, comm: 'sh', ticks: 1, rssKb: 1 }))

      const host = yield* makeHost(options())
      const first = yield* host.processes

      yield* Effect.promise(() => addProcess({ pid: 101, comm: 'sh', ticks: 1, rssKb: 1 }))

      expect(yield* host.processes).toEqual(first)
    })
  )

  it.live("reads a cgroup's processes, their CPU over their life, the gone ones left out", () =>
    Effect.gen(function* () {
      const worktree = path.join(root, 'repos', 'o-o-fix')

      yield* Effect.promise(async () => {
        // Up 1000 s; started at 0: 5000 ticks over 1000 s is 0.05 cores.
        await write('uptime', '1000.00 1.00\n')
        await write('100/stat', statLine(100, 'everystate', 5000, 0))
        await write('100/status', 'Name:\teverystate\nVmRSS:\t1024 kB\nVmSwap:\t0 kB\n')
        await mkdir(worktree, { recursive: true })
        await symlink(worktree, path.join(proc(), '100', 'cwd'))
        await addProcess({ pid: 101, comm: 'sh', ticks: 1, rssKb: 1 })
      })

      const host = yield* makeHost(options())
      const members = yield* host.processesOf([100, 999])

      expect(members.map(item => [item.pid, item.name, item.cwd, item.memory])).toEqual([
        [100, 'everystate', worktree, 2 ** 20]
      ])
      expect(members[0]?.cores).toBeCloseTo(0.05)
    })
  )

  it.effect("takes a hidden folder from the nearest ancestor's outside the cgroup", () =>
    Effect.gen(function* () {
      const worktree = path.join(root, 'repos', 'o-o-fix')

      yield* Effect.promise(async () => {
        // The agent's shell (40, its folder readable) runs a sandboxed shell (50, hidden), which
        // runs the scope's pnpm (100) and its worker (101), both hidden.
        await write('uptime', '1000.00 1.00\n')
        await addProcess({ pid: 40, comm: 'zsh', ticks: 1, rssKb: 1, cwd: worktree })
        await write('50/stat', statLine(50, 'zsh', 1, 1000, 'S', 40))
        await write('100/stat', statLine(100, 'MainThread', 1, 1000, 'S', 50))
        await write('100/status', 'Name:\tMainThread\nVmRSS:\t1024 kB\n')
        await write('101/stat', statLine(101, 'MainThread', 1, 1000, 'S', 100))
        await write('101/status', 'Name:\tMainThread\nVmRSS:\t1024 kB\n')
      })

      const host = yield* makeHost(options())

      expect((yield* host.processesOf([100, 101])).map(item => [item.pid, item.cwd])).toEqual([
        [100, worktree],
        [101, worktree]
      ])
    })
  )

  it.effect('is unavailable when /proc cannot be listed', () =>
    Effect.gen(function* () {
      const host = yield* makeHost({ ...options(), proc: path.join(root, 'missing') })

      expect(Option.isNone(yield* host.processes)).toBe(true)
    })
  )
})
