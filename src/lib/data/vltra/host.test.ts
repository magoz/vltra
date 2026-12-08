import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'
import { TestClock } from 'effect/testing'
import { hostSummary, loadHostSummary, loadHostUsage } from '@/lib/data/vltra/host'
import { HostSamplerLive } from '@/lib/data/vltra/host-sampler'
import { fromSnapshot } from '@/domain/VltraModel'
import type { OpenCodeSnapshot } from '@/domain/VltraModel'
import { VltraStore, makeVltraStore } from '@/lib/data/vltra/store'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import type { RepoCheckout } from '@/domain/Vltra'
import { makeFakeDocker } from '@/lib/services/docker/testing/fake-docker'
import { makeFakeHostHistoryFile } from '@/lib/services/host-history/testing/fake-host-history'
import type { CgroupReading, ScopesReading } from '@/lib/services/host/service'
import { makeFakeHost, quietHost, scopeReading } from '@/lib/services/host/testing/fake-host'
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
  }
]

const snapshot: OpenCodeSnapshot = {
  ...emptySnapshot,
  sessions: [sessionRecord('ses_fix', { directory: ooFix, title: 'Model checking' })],
  running: ['ses_fix'],
  projects: [{ id: 'prj_oo', name: 'o-o', directory: oo }]
}

const model = fromSnapshot(snapshot, baseTime + 10 * minute, new Map())

describe('hostSummary', () => {
  it('sends memory in use, swap only when there is some, avg60 pressure, usable disk', () => {
    expect(
      hostSummary({
        ...quietHost,
        memory: { total: 64 * gib, available: 40 * gib, swapTotal: 0, swapFree: 0 },
        cpuPressure: { some: { avg10: 12, avg60: 10, avg300: 9 }, full: undefined },
        memoryPressure: {
          some: { avg10: 1, avg60: 2, avg300: 2 },
          full: { avg10: 0.5, avg60: 1, avg300: 1 }
        },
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

  it("sends OpenCode's and Vltra's memory stall (avg60) from their cgroups, those known", () => {
    const window = (avg60: number) => ({
      some: { avg10: 30, avg60, avg300: avg60 },
      full: undefined
    })

    const cgroups: CgroupReading = {
      opencode: { path: '/opencode.service', memory: window(7) },
      vltra: { path: '/vltra.service', memory: window(0) }
    }

    expect(hostSummary({ ...quietHost, cgroups }).memoryWaits).toEqual({ opencode: 7, vltra: 0 })
    expect(
      hostSummary({ ...quietHost, cgroups: { ...cgroups, opencode: undefined } }).memoryWaits
    ).toEqual({ vltra: 0 })
    expect(hostSummary({ ...quietHost, cgroups: undefined }).memoryWaits).toBeUndefined()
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

  const check = '/user.slice/user-1000.slice/user@1000.service/app.slice/run-p1-i1.scope'

  const scopes = (at: number, usage: number): ScopesReading => ({
    at,
    usage: usage * 2,
    scopes: [
      scopeReading(check, {
        argv: ['node', '/usr/bin/pnpm', 'models:check'],
        cwd: `${ooFix}/packages/core`,
        usage,
        memory: 4 * gib,
        started: at - minute
      })
    ]
  })

  /** The loaders over a running sampler, with what the fakes say. */
  const services = Effect.gen(function* () {
    const host = yield* makeFakeHost(Option.some(quietHost), Option.some(scopes(0, 0)))
    const docker = yield* makeFakeDocker()
    const fakeRepos = yield* makeFakeRepos(checkouts)
    const historyFile = yield* makeFakeHostHistoryFile()
    const base = Layer.mergeAll(host.layer, docker.layer, fakeRepos.layer, store, historyFile.layer)
    const context = yield* Layer.build(Layer.provideMerge(HostSamplerLive, base))

    return { host, fakeRepos, context }
  })

  it.effect('the summary: none off Linux; no history (the panel reads it with who)', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, context } = yield* services

        yield* TestClock.adjust('10 millis')
        yield* host.setScopes(Option.some(scopes(1000, 19_000_000)))
        yield* TestClock.adjust('1 second')

        const summary = Option.getOrUndefined(yield* Effect.provide(loadHostSummary, context))

        expect(summary?.cores).toBe(32)
        expect(summary !== undefined && 'history' in summary).toBe(false)

        yield* host.setReading(Option.none())

        expect(Option.isNone(yield* Effect.provide(loadHostSummary, context))).toBe(true)
      })
    )
  )

  it.effect("who carries the range asked for, in that range's buckets", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, context } = yield* services

        yield* TestClock.adjust('10 millis')
        yield* host.setScopes(Option.some(scopes(1000, 19_000_000)))
        yield* TestClock.adjust('1 second')

        const bucket = { at: 0, cores: 38, memory: 16 * gib, overloaded: false, stalled: false }
        const spike = { at: 0, command: 'models:check', cores: 19 }

        const hour = Option.getOrUndefined(yield* Effect.provide(loadHostUsage('1h'), context))

        const tenMinutes = Option.getOrUndefined(
          yield* Effect.provide(loadHostUsage('10m'), context)
        )

        const day = Option.getOrUndefined(yield* Effect.provide(loadHostUsage('24h'), context))

        expect(hour?.history).toMatchObject({
          range: '1h',
          bucket: 60_000,
          buckets: [bucket],
          spikes: [spike]
        })
        expect(tenMinutes?.history).toMatchObject({
          range: '10m',
          bucket: 10_000,
          count: 60,
          buckets: [bucket],
          spikes: [spike]
        })
        // The day from its minutes: the current one, not rolled up yet.
        expect(day?.history).toMatchObject({
          range: '24h',
          bucket: 30 * 60_000,
          count: 48,
          buckets: [bucket],
          spikes: [spike]
        })
      })
    )
  )

  it.effect(
    "who: none before two samples, then the sample placed in the launcher's checkouts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { host, fakeRepos, context } = yield* services

          yield* TestClock.adjust('10 millis')

          expect(Option.isNone(yield* Effect.provide(loadHostUsage('1h'), context))).toBe(true)

          yield* host.setScopes(Option.some(scopes(1000, 19_000_000)))
          yield* TestClock.adjust('1 second')

          const usage = Option.getOrUndefined(yield* Effect.provide(loadHostUsage('1h'), context))

          expect(yield* fakeRepos.listed).toEqual([[oo]])
          expect(usage?.groups).toEqual([
            {
              session: { id: 'ses_fix', title: 'Model checking' },
              repo: 'o-o',
              branch: 'fix/lost-send-ack',
              directory: ooFix,
              working: 1,
              cores: 19,
              memory: 4 * gib,
              commands: [
                {
                  kind: 'model-check',
                  command: 'pnpm models:check',
                  instances: 1,
                  browsers: 0,
                  cores: 19,
                  memory: 4 * gib,
                  age: 60,
                  memoryWait: 0,
                  repo: 'o-o',
                  branch: 'fix/lost-send-ack',
                  directory: ooFix
                }
              ]
            }
          ])
        })
      )
  )

  it.effect('lists the checkouts again in the background once a minute old', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, fakeRepos, context } = yield* services

        yield* host.setScopes(Option.some(scopes(1000, 0)))
        yield* TestClock.adjust('1 second')
        yield* Effect.provide(loadHostUsage('1h'), context)
        yield* TestClock.adjust('30 seconds')
        yield* Effect.provide(loadHostUsage('1h'), context)

        expect(yield* fakeRepos.listed).toHaveLength(1)

        yield* TestClock.adjust('31 seconds')
        yield* Effect.provide(loadHostUsage('1h'), context)
        yield* TestClock.adjust('10 millis')

        expect(yield* fakeRepos.listed).toHaveLength(2)
      })
    )
  )
})
