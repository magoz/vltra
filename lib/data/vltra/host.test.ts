import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'
import {
  groupProcesses,
  heaviest,
  heaviestGroups,
  hostSummary,
  loadHeaviest,
  loadHostSummary,
  machineShare,
  placeOf,
  sessionIn
} from '@/lib/data/vltra/host'
import { fromSnapshot } from '@/lib/data/vltra/model'
import type { OpenCodeSnapshot } from '@/lib/data/vltra/model'
import { buildRows } from '@/lib/data/vltra/snapshot'
import { VltraStore, makeVltraStore } from '@/lib/data/vltra/store'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import type { RepoCheckout } from '@/lib/data/vltra/types'
import type { ProcessUsage } from '@/lib/services/host/service'
import { makeFakeHost, quietHost } from '@/lib/services/host/testing/fake-host'
import { emptySnapshot } from '@/lib/services/opencode/testing/fake-opencode'
import { makeFakeRepos } from '@/lib/services/repos/testing/fake-repos'

const gib = 2 ** 30

const minute = 60_000

const repos = '/home/me/dev/repos'

const oo = `${repos}/o-o`

const ooFix = `${repos}/o-o-fix-lost-send-ack`

const checkouts: ReadonlyArray<RepoCheckout> = [
  {
    name: 'o-o',
    directory: oo,
    branch: 'main',
    worktrees: [{ directory: ooFix, branch: 'fix/lost-send-ack', owner: 'dotfiles' }]
  },
  { name: 'vltra', directory: `${repos}/vltra`, worktrees: [] }
]

const snapshot: OpenCodeSnapshot = {
  ...emptySnapshot,
  sessions: [
    sessionRecord('ses_fix_old', {
      directory: ooFix,
      title: 'Earlier run',
      idle: baseTime + 5 * minute,
      outcome: 'succeeded'
    }),
    sessionRecord('ses_fix_run', {
      directory: ooFix,
      title: 'Model checking',
      created: baseTime + minute
    }),
    sessionRecord('ses_main', {
      directory: `${oo}/apps/web`,
      title: 'Main work',
      idle: baseTime + 2 * minute,
      outcome: 'succeeded'
    })
  ],
  running: ['ses_fix_run'],
  projects: [{ id: 'prj_oo', name: 'o-o', directory: oo }]
}

const model = fromSnapshot(snapshot, baseTime + 10 * minute, new Map())

const rows = buildRows(model, webUrl)

const processUsage = (
  overrides: Partial<ProcessUsage> & Pick<ProcessUsage, 'pid'>
): ProcessUsage => ({
  name: 'node',
  cwd: undefined,
  cores: 0,
  memory: 0,
  role: undefined,
  ...overrides
})

describe('hostSummary', () => {
  it('sends memory in use, swap only when there is some, avg60 pressure, usable disk', () => {
    expect(
      hostSummary({
        ...quietHost,
        memory: { total: 64 * gib, available: 40 * gib, swapTotal: 0, swapFree: 0 },
        cpuPressure: { some: { avg10: 12, avg60: 10 }, full: undefined },
        memoryPressure: { some: { avg10: 1, avg60: 2 }, full: { avg10: 0.5, avg60: 1 } },
        disk: { total: 100 * gib, used: 60 * gib, available: 35 * gib }
      })
    ).toEqual({
      hostname: 'box',
      cores: 32,
      uptime: quietHost.uptime,
      load: quietHost.load,
      cpuPressure: { some: 10 },
      memory: { used: 24 * gib, total: 64 * gib },
      memoryPressure: { some: 2, full: 1 },
      disk: { used: 60 * gib, total: 95 * gib }
    })
  })

  it('leaves out what the kernel did not report', () => {
    expect(
      hostSummary({
        ...quietHost,
        memory: undefined,
        cpuPressure: undefined,
        memoryPressure: undefined,
        disk: undefined
      })
    ).toEqual({
      hostname: 'box',
      cores: 32,
      uptime: quietHost.uptime,
      load: quietHost.load
    })
  })
})

describe('heaviest: grouping and ranking', () => {
  it('sums processes of one program in one folder, keeping OpenCode and Vltra apart', () => {
    const groups = groupProcesses([
      processUsage({ pid: 1, name: 'workerd', cwd: ooFix, cores: 0.3, memory: gib }),
      processUsage({ pid: 2, name: 'workerd', cwd: ooFix, cores: 0.4, memory: gib / 2 }),
      processUsage({ pid: 3, name: 'workerd', cwd: oo, cores: 0.1, memory: gib }),
      processUsage({ pid: 4, name: 'opencode', cores: 0.4, memory: gib, role: 'opencode' }),
      processUsage({ pid: 5, name: 'opencode', cores: 0.1, memory: gib / 4 })
    ])

    expect(groups.map(group => [group.name, group.cwd, group.processes, group.memory])).toEqual([
      ['workerd', ooFix, 2, 1.5 * gib],
      ['workerd', oo, 1, gib],
      ['opencode', undefined, 1, gib],
      ['opencode', undefined, 1, gib / 4]
    ])
    expect(groups[0]?.cores).toBeCloseTo(0.7)
  })

  it('ranks by the larger share of the machine, CPU of the cores or memory of RAM', () => {
    const machine = { cores: 32, memory: 64 * gib }

    expect(machineShare({ cores: 16, memory: gib }, machine)).toBe(0.5)
    expect(machineShare({ cores: 0.1, memory: 32 * gib }, machine)).toBe(0.5)

    const ranked = heaviestGroups(
      groupProcesses([
        processUsage({ pid: 1, name: 'idle', cores: 0, memory: 0 }),
        processUsage({ pid: 2, name: 'everystate', cores: 19, memory: 4 * gib }),
        processUsage({ pid: 3, name: 'next-server', cores: 0.1, memory: 20 * gib }),
        processUsage({ pid: 4, name: 'esbuild', cores: 2, memory: gib / 10 }),
        processUsage({ pid: 5, name: 'a', cores: 0, memory: gib }),
        processUsage({ pid: 6, name: 'b', cores: 0, memory: 2 * gib }),
        processUsage({ pid: 7, name: 'c', cores: 0, memory: 3 * gib })
      ]),
      machine
    )

    expect(ranked.map(group => group.name)).toEqual([
      'everystate',
      'next-server',
      'esbuild',
      'c',
      'b'
    ])
  })
})

describe('heaviest: places', () => {
  it("prefers the checkout's working session, else its latest", () => {
    expect(sessionIn(rows, ooFix)).toEqual({
      id: 'ses_fix_run',
      title: 'Model checking',
      state: 'working'
    })
    expect(sessionIn(rows, oo)?.id).toBe('ses_main')
    expect(sessionIn(rows, `${repos}/vltra`)).toBeUndefined()
  })

  it('maps a folder to the innermost checkout: repo, branch and the session living there', () => {
    expect(placeOf({ cwd: `${ooFix}/packages/core`, role: undefined }, checkouts, rows)).toEqual({
      kind: 'checkout',
      repo: 'o-o',
      directory: ooFix,
      branch: 'fix/lost-send-ack',
      session: { id: 'ses_fix_run', title: 'Model checking', state: 'working' }
    })
    expect(placeOf({ cwd: `${repos}/vltra`, role: undefined }, checkouts, rows)).toEqual({
      kind: 'checkout',
      repo: 'vltra',
      directory: `${repos}/vltra`
    })
  })

  it("names OpenCode's and Vltra's own processes, other folders, and unreadable ones", () => {
    expect(placeOf({ cwd: '/home/me', role: 'opencode' }, checkouts, rows)).toEqual({
      kind: 'opencode'
    })
    expect(placeOf({ cwd: `${repos}/vltra`, role: 'vltra' }, checkouts, rows)).toEqual({
      kind: 'vltra'
    })
    expect(placeOf({ cwd: '/home/me/subs', role: undefined }, checkouts, rows)).toEqual({
      kind: 'directory',
      directory: '/home/me/subs'
    })
    expect(placeOf({ cwd: undefined, role: undefined }, checkouts, rows)).toEqual({
      kind: 'unknown'
    })
  })

  it('lists the five heaviest groups, placed', () => {
    const list = heaviest({
      processes: [
        processUsage({ pid: 1, name: 'everystate', cwd: ooFix, cores: 19, memory: 4.4 * gib }),
        processUsage({ pid: 2, name: 'workerd', cwd: oo, cores: 0.3, memory: gib }),
        processUsage({ pid: 3, name: 'workerd', cwd: oo, cores: 0.4, memory: 0.7 * gib })
      ],
      machine: { cores: 32, memory: 62 * gib },
      repos: checkouts,
      rows
    })

    expect(list.consumers.map(item => [item.name, item.processes, item.place.kind])).toEqual([
      ['everystate', 1, 'checkout'],
      ['workerd', 2, 'checkout']
    ])
  })
})

describe('loading', () => {
  const store = Layer.effect(
    VltraStore,
    Effect.gen(function* () {
      const created = yield* makeVltraStore(webUrl)

      yield* created.commit(view => ({ ...view, model }))

      return created
    })
  )

  it.effect('the summary is none off Linux', () =>
    Effect.gen(function* () {
      const host = yield* makeFakeHost()

      expect(
        Option.getOrUndefined(yield* loadHostSummary.pipe(Effect.provide(host.layer)))?.cores
      ).toBe(32)

      yield* host.setReading(Option.none())

      expect(Option.isNone(yield* loadHostSummary.pipe(Effect.provide(host.layer)))).toBe(true)
    })
  )

  it.effect("places the heaviest in the launcher's checkouts, OpenCode's projects listed", () =>
    Effect.gen(function* () {
      const host = yield* makeFakeHost(
        Option.some(quietHost),
        Option.some([
          processUsage({ pid: 1, name: 'everystate', cwd: ooFix, cores: 19, memory: gib })
        ])
      )

      const fakeRepos = yield* makeFakeRepos(checkouts)
      const layer = Layer.mergeAll(host.layer, fakeRepos.layer, store)

      const list = Option.getOrUndefined(yield* loadHeaviest.pipe(Effect.provide(layer)))

      expect(yield* fakeRepos.listed).toEqual([[oo]])
      expect(list?.consumers[0]?.place).toMatchObject({
        kind: 'checkout',
        repo: 'o-o',
        session: { id: 'ses_fix_run' }
      })

      yield* host.setProcesses(Option.none())

      expect(Option.isNone(yield* loadHeaviest.pipe(Effect.provide(layer)))).toBe(true)
    })
  )
})
