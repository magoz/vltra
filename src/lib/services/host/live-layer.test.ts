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
  readonly ppid?: number
  /** Clock ticks after boot. */
  readonly start?: number
  readonly state?: string
  readonly cwd?: string
  readonly argv?: ReadonlyArray<string>
  readonly session?: string
  /** CPU time so far, clock ticks. */
  readonly ticks?: number
  readonly rssKb?: number
}) => {
  await write(
    `${input.pid}/stat`,
    statLine(input.pid, input.comm, input.ticks ?? 0, input.start, input.state, input.ppid)
  )

  await write(`${input.pid}/status`, `Name:\t${input.comm}\nVmRSS:\t${input.rssKb ?? 0} kB\n`)

  if (input.argv !== undefined) await write(`${input.pid}/cmdline`, `${input.argv.join('\0')}\0`)

  if (input.session !== undefined) {
    await write(`${input.pid}/environ`, `HOME=/home/me\0OPENCODE_SESSION_ID=${input.session}\0`)
  }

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
        cpuPressure: { some: { avg10: 12, avg60: 10, avg300: 9 }, full: undefined },
        memoryPressure: {
          some: { avg10: 11, avg60: 10.2, avg300: 1 },
          full: { avg10: 9, avg60: 8, avg300: 1 }
        }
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

  it.effect("reads OpenCode's and Vltra's cgroups' memory pressure", () =>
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

        await writeCgroup(`${opencodeGroup}/memory.pressure`, memoryPressure(40, 7))
        await writeCgroup(`${vltraGroup}/memory.pressure`, memoryPressure(0.5, 0.2))
      })

      const host = yield* makeHost(options())
      const reading = Option.getOrUndefined(yield* host.reading)

      expect(reading?.cgroups).toEqual({
        opencode: {
          path: opencodeGroup,
          memory: {
            some: { avg10: 40, avg60: 7, avg300: 0 },
            full: { avg10: 40, avg60: 7, avg300: 0 }
          }
        },
        vltra: {
          path: vltraGroup,
          memory: {
            some: { avg10: 0.5, avg60: 0.2, avg300: 0 },
            full: { avg10: 0.5, avg60: 0.2, avg300: 0 }
          }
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
          memory: {
            some: { avg10: 0, avg60: 0, avg300: 0 },
            full: { avg10: 0, avg60: 0, avg300: 0 }
          }
        }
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

describe('HostLive scopes', () => {
  const app = `${user}/app.slice`
  const checkScope = `${app}/run-p100-i1.scope`
  const e2eScope = `${app}/run-p110-i2.scope`
  const orphanScope = `${app}/run-p120-i3.scope`
  const docker = `/system.slice/docker-${'a'.repeat(64)}.scope`

  it.effect(
    "reads each leaf cgroup's counters, its oldest process's command and folder, its browsers",
    () =>
      Effect.gen(function* () {
        const worktree = path.join(root, 'repos', 'o-o-fix')
        const sandboxed = path.join(root, 'repos', 'o-o-e2e')

        yield* Effect.promise(async () => {
          await write('uptime', '1000.00 1.00\n')
          await write('200/cgroup', `0::${opencodeGroup}\n`)
          await write('300/cgroup', `0::${vltraGroup}\n`)
          await mkdir(path.join(root, 'state', 'opencode'), { recursive: true })
          await writeFile(options().serviceFile, JSON.stringify({ url: 'http://x', pid: 200 }))
          await writeCgroup('cpu.stat', 'usage_usec 900000000\n')

          // An agent's pnpm command: pnpm (oldest) and the model checker it started.
          await writeCgroup(`${checkScope}/cgroup.procs`, '101\n100\n')
          await writeCgroup(`${checkScope}/cpu.stat`, 'usage_usec 21000000\nuser_usec 1\n')
          await writeCgroup(`${checkScope}/memory.current`, '6000\n')
          await writeCgroup(`${checkScope}/memory.swap.current`, '1000\n')
          await writeCgroup(`${checkScope}/memory.pressure`, memoryPressure(10, 4))
          await addProcess({
            pid: 100,
            comm: 'node',
            start: 50_000,
            cwd: worktree,
            argv: ['node', '/usr/bin/pnpm', '-s', 'models:check'],
            session: 'ses_check'
          })
          await addProcess({ pid: 101, comm: 'everystate', ppid: 100, start: 50_100 })

          // A sandboxed shell's e2e run: its folder from the shell outside the cgroup.
          await writeCgroup(`${e2eScope}/cgroup.procs`, '110\n111\n112\n113\n')
          await addProcess({ pid: 90, comm: 'bash', cwd: sandboxed, session: 'ses_e2e' })
          await addProcess({
            pid: 110,
            comm: 'node',
            ppid: 90,
            start: 60_000,
            argv: ['node', '/usr/bin/pnpm', 'test:e2e']
          })
          await addProcess({ pid: 111, comm: 'chrome', ppid: 110, start: 60_100 })
          await addProcess({ pid: 112, comm: 'chrome', ppid: 111, start: 60_200 })
          await addProcess({ pid: 113, comm: 'zombie', ppid: 110, start: 60_300, state: 'Z' })

          // pnpm gone, its program reparented to the user manager: no folder from there.
          await writeCgroup(`${orphanScope}/cgroup.procs`, '120\n')
          await addProcess({ pid: 942, comm: 'systemd', cwd: root })
          await addProcess({
            pid: 120,
            comm: 'workerd',
            ppid: 942,
            start: 70_000,
            argv: ['/repos/o-o/node_modules/.bin/workerd', 'serve']
          })

          await writeCgroup(`${opencodeGroup}/cgroup.procs`, '200\n')
          await addProcess({ pid: 200, comm: 'opencode', argv: ['opencode', 'serve'] })
          await writeCgroup(`${docker}/cgroup.procs`, '')
        })

        const host = yield* makeHost(options())
        const reading = Option.getOrUndefined(yield* host.scopes)
        const byPath = new Map(reading?.scopes.map(scope => [scope.path, scope]))

        expect(reading?.usage).toBe(900_000_000)
        expect(byPath.has(docker)).toBe(false)
        expect(byPath.get(checkScope)).toMatchObject({
          role: undefined,
          usage: 21_000_000,
          memory: 6000,
          swap: 1000,
          pressure: { avg10: 10, avg60: 4, avg300: 0 },
          pids: 2,
          argv: ['node', '/usr/bin/pnpm', '-s', 'models:check'],
          names: ['everystate', 'node'],
          browsers: 0,
          cwd: worktree,
          session: 'ses_check'
        })
        // Started 500 s after boot, read 1000 s after: 500 s before the reading.
        expect((reading?.at ?? 0) - (byPath.get(checkScope)?.started ?? 0)).toBe(500_000)
        expect(byPath.get(e2eScope)).toMatchObject({
          pids: 4,
          argv: ['node', '/usr/bin/pnpm', 'test:e2e'],
          browsers: 1,
          cwd: sandboxed,
          session: 'ses_e2e',
          usage: 0,
          memory: 0,
          pressure: undefined
        })
        expect(byPath.get(e2eScope)?.names).not.toContain('zombie')
        expect(byPath.get(orphanScope)).toMatchObject({
          names: ['workerd'],
          cwd: undefined,
          session: undefined
        })
        expect(byPath.get(opencodeGroup)?.role).toBe('opencode')
      })
  )

  it.effect('reads a cgroup again from memory: its processes and representative kept', () =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        await write('uptime', '1000.00 1.00\n')
        await writeCgroup(`${checkScope}/cgroup.procs`, '100\n')
        await addProcess({ pid: 100, comm: 'node', start: 50_000, argv: ['node', 'a.js'] })
      })

      const host = yield* makeHost(options())

      yield* host.scopes
      // The process's files gone: the walk does not read them again.
      yield* Effect.promise(() => rm(path.join(proc(), '100'), { recursive: true }))

      const again = Option.getOrUndefined(yield* host.scopes)

      expect(again?.scopes[0]).toMatchObject({ argv: ['node', 'a.js'], names: ['node'] })
    })
  )

  it.effect(
    "splits OpenCode's cgroup: agents' shell trees as commands, the server and its tools as OpenCode",
    () =>
      Effect.gen(function* () {
        const tmp = path.join(root, 'tmp')

        const setTicks = (pid: number, comm: string, ticks: number, ppid: number, start: number) =>
          write(`${pid}/stat`, statLine(pid, comm, ticks, start, 'S', ppid))

        yield* Effect.promise(async () => {
          await write('uptime', '1000.00 1.00\n')
          await write('200/cgroup', `0::${opencodeGroup}\n`)
          await mkdir(path.join(root, 'state', 'opencode'), { recursive: true })
          await writeFile(options().serviceFile, JSON.stringify({ url: 'http://x', pid: 200 }))
          await writeCgroup(
            `${opencodeGroup}/cgroup.procs`,
            '200\n201\n210\n211\n212\n213\n220\n221\n230\n240\n'
          )
          // Orphans: OpenCode's browser's helper (no session) and an agent's daemon.
          await addProcess({ pid: 230, comm: 'chrome', ppid: 942, start: 30, rssKb: 50 })
          await addProcess({
            pid: 240,
            comm: 'agent-browser',
            ppid: 942,
            start: 96_000,
            cwd: tmp,
            session: 'ses_browse',
            argv: ['agent-browser', 'daemon']
          })
          await writeCgroup(`${opencodeGroup}/cpu.stat`, 'usage_usec 1\n')
          await writeCgroup(`${opencodeGroup}/memory.current`, String(900 * 1024))
          await writeCgroup(`${opencodeGroup}/memory.swap.current`, '0')
          await addProcess({ pid: 942, comm: 'systemd', cwd: root })
          await addProcess({
            pid: 200,
            comm: 'opencode',
            ppid: 942,
            start: 10,
            ticks: 500,
            rssKb: 300,
            argv: ['opencode', 'serve']
          })
          await addProcess({ pid: 201, comm: 'browse', ppid: 200, start: 20, ticks: 50 })
          // An agent's shell tool: `zsh -c /tmp/loop.sh`, its loop and two burners.
          await addProcess({
            pid: 210,
            comm: 'zsh',
            ppid: 200,
            start: 90_000,
            cwd: tmp,
            session: 'ses_loop',
            argv: ['/usr/bin/zsh', '-c', '/tmp/loop.sh']
          })
          await addProcess({
            pid: 211,
            comm: 'loop.sh',
            ppid: 210,
            start: 90_010,
            rssKb: 100,
            argv: ['/bin/bash', '/tmp/loop.sh']
          })
          await addProcess({
            pid: 212,
            comm: 'MainThread',
            ppid: 211,
            start: 90_020,
            ticks: 0,
            rssKb: 200
          })
          await addProcess({
            pid: 213,
            comm: 'MainThread',
            ppid: 211,
            start: 90_020,
            ticks: 0,
            rssKb: 200
          })
          // A shell only waiting on a pnpm command (in a scope of its own): OpenCode's.
          await addProcess({
            pid: 220,
            comm: 'zsh',
            ppid: 200,
            start: 95_000,
            argv: ['zsh', '-c', 'x']
          })
          await addProcess({ pid: 221, comm: 'timeout', ppid: 220, start: 95_010 })
        })

        const host = yield* makeHost(options())
        const first = Option.getOrUndefined(yield* host.scopes)
        const loop = `${opencodeGroup}#210`

        expect(first?.scopes.map(scope => scope.path)).toEqual([
          opencodeGroup,
          loop,
          `${opencodeGroup}#240`
        ])
        expect(first?.scopes[1]).toMatchObject({
          role: undefined,
          within: 'opencode',
          argv: ['/bin/bash', '/tmp/loop.sh'],
          cwd: tmp,
          session: 'ses_loop',
          pids: 4,
          memory: 500 * 1024,
          // CPU from the first walk on: nothing before it is known.
          usage: 0
        })
        expect(first?.scopes[2]).toMatchObject({ within: 'opencode', session: 'ses_browse' })
        expect(first?.scopes[0]).toMatchObject({
          role: 'opencode',
          within: undefined,
          pids: 5,
          memory: 400 * 1024,
          usage: 0
        })

        // 10 s later: the burners used 20 s each, the server 1 s.
        yield* Effect.promise(async () => {
          await write('uptime', '1010.00 1.00\n')
          await setTicks(212, 'MainThread', 1000, 211, 90_020)
          await setTicks(213, 'MainThread', 1000, 211, 90_020)
          await setTicks(200, 'opencode', 600, 942, 10)
        })

        const second = Option.getOrUndefined(yield* host.scopes)
        const usage = new Map(second?.scopes.map(scope => [scope.path, scope.usage]))

        expect(usage.get(loop)).toBe(20_000_000)
        expect(usage.get(opencodeGroup)).toBe(1_000_000)
      })
  )

  it.effect('is unavailable without a cgroup tree', () =>
    Effect.gen(function* () {
      const host = yield* makeHost(options())

      expect(Option.isNone(yield* host.scopes)).toBe(true)
    })
  )
})
