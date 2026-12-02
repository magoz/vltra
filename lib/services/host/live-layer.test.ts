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

/** A `/proc/<pid>/stat` line with `ticks` of user time and the start `start`. */
const statLine = (pid: number, comm: string, ticks: number, start = 1000, state = 'S') =>
  `${pid} (${comm}) ${state} 1 1 1 0 -1 0 0 0 0 0 ${ticks} 0 0 0 20 0 1 0 ${start} 0 0\n`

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

const options = () => ({ proc: proc(), disk: root, hostname: 'box', cores: 32, self: 300 })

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
        disk: undefined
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

  it.effect('is unavailable when /proc cannot be listed', () =>
    Effect.gen(function* () {
      const host = yield* makeHost({ ...options(), proc: path.join(root, 'missing') })

      expect(Option.isNone(yield* host.processes)).toBe(true)
    })
  )
})
