import { describe, expect, it } from '@effect/vitest'
import { Context, Effect, Layer, Option } from 'effect'
import { TestClock } from 'effect/testing'
import {
  HostSampler,
  HostSamplerLive,
  historyPoint,
  machineCores,
  scopeCores,
  topOf
} from '@/lib/data/vltra/host-sampler'
import type { HostSample } from '@/lib/data/vltra/host-sampler'
import type { HistoryPoint, HistorySeries, MinutePoint } from '@/domain/HostHistory'
import { VltraStore, makeVltraStore } from '@/lib/data/vltra/store'
import { webUrl } from '@/lib/data/vltra/testing/fixtures'
import { makeFakeDocker } from '@/lib/services/docker/testing/fake-docker'
import { makeFakeHostHistoryFile } from '@/lib/services/host-history/testing/fake-host-history'
import type { ScopeReading, ScopesReading } from '@/lib/services/host/service'
import { makeFakeHost, quietHost, scopeReading } from '@/lib/services/host/testing/fake-host'
import { makeFakeRepos } from '@/lib/services/repos/testing/fake-repos'

const gib = 2 ** 30

const app = '/user.slice/user-1000.slice/user@1000.service/app.slice'

const check = `${app}/run-p1-i1.scope`

const docker = `/system.slice/docker-${'a'.repeat(64)}.scope`

const reading = (
  at: number,
  usage: number | undefined,
  scopes: ReadonlyArray<ScopeReading>
): ScopesReading => ({ at, usage, scopes })

describe('cores from CPU time', () => {
  it("divides each cgroup's CPU time since the last reading by the time between", () => {
    const cores = scopeCores(
      reading(0, 0, [scopeReading(check, { usage: 1_000_000 })]),
      reading(10_000, 0, [scopeReading(check, { usage: 211_000_000 })])
    )

    expect(cores.get(check)).toBe(21)
  })

  it("counts a cgroup new since then from zero: all its time is the interval's", () => {
    const fresh = `${app}/run-p2-i2.scope`

    const cores = scopeCores(
      reading(0, 0, []),
      reading(10_000, 0, [scopeReading(fresh, { usage: 5_000_000, started: 4000 })])
    )

    expect(cores.get(fresh)).toBe(0.5)
  })

  it('counts one older than the last reading but unseen then as unknown, 0', () => {
    const cores = scopeCores(
      reading(60_000, 0, []),
      reading(70_000, 0, [scopeReading(check, { usage: 5_000_000, started: 1000 })])
    )

    expect(cores.get(check)).toBe(0)
  })

  it('counts from zero when the counter went back (a new cgroup at the same path)', () => {
    const cores = scopeCores(
      reading(0, 0, [scopeReading(check, { usage: 900_000_000 })]),
      reading(10_000, 0, [scopeReading(check, { usage: 20_000_000 })])
    )

    expect(cores.get(check)).toBe(2)
  })

  it('knows nothing without an earlier reading', () => {
    expect(scopeCores(undefined, reading(0, 0, [scopeReading(check)])).get(check)).toBe(0)
  })

  it("takes the machine's from the root cgroup, else sums the cgroups", () => {
    const before = reading(0, 1_000_000, [])
    const after = reading(2000, 59_000_000, [])

    expect(machineCores(before, after, new Map())).toBe(29)
    expect(
      machineCores(
        reading(0, undefined, []),
        after,
        new Map([
          [check, 3],
          ['/b', 1.5]
        ])
      )
    ).toBe(4.5)
  })
})

describe('the compact hour', () => {
  const scope = (path: string, cores: number, fields: Partial<ScopeReading> = {}) => ({
    ...scopeReading(path, fields),
    cores,
    labels: {}
  })

  it('keeps the top three commands by cores, alike ones summed', () => {
    expect(
      topOf([
        scope(check, 21, { argv: ['node', '/usr/bin/pnpm', 'models:check'] }),
        scope(`${app}/a.scope`, 2, { argv: ['chrome'], names: ['chrome'] }),
        scope(`${app}/b.scope`, 2, { argv: ['chrome'], names: ['chrome'] }),
        scope(`${app}/c.scope`, 3, { argv: ['node', '/usr/bin/pnpm', 'test:e2e'] }),
        scope(`${app}/d.scope`, 1, { role: 'opencode' }),
        scope(`${app}/e.scope`, 0, { argv: ['sleep'] })
      ])
    ).toEqual([
      { command: 'models:check', cores: 21 },
      { command: 'chrome', cores: 4 },
      { command: 'test:e2e', cores: 3 }
    ])
  })

  it('turns a sample into a point: RAM and swap in use, OpenCode and Vltra stall, two decimals', () => {
    const sample: HostSample = {
      at: 5,
      cores: 12.004_321,
      scopes: [scope(check, 21.123_456, { argv: ['node', '/usr/bin/pnpm', 'models:check'] })],
      cost: 2,
      reading: {
        ...quietHost,
        cgroups: {
          opencode: {
            path: '/o',
            memory: { some: { avg10: 7, avg60: 1, avg300: 0 }, full: undefined }
          },
          vltra: undefined
        }
      }
    }

    expect(historyPoint(sample)).toEqual({
      at: 5,
      cores: 12,
      load: 4,
      memory: 16 * gib,
      memoryTotal: 72 * gib,
      stall: 7,
      top: [{ command: 'models:check', cores: 21.12 }]
    })
  })
})

describe('the sampler', () => {
  const store = Layer.effect(VltraStore, makeVltraStore(webUrl))

  const start = (setup: { readonly dockerDown?: boolean; readonly saved?: HistorySeries } = {}) =>
    Effect.gen(function* () {
      const host = yield* makeFakeHost(
        Option.some(quietHost),
        Option.some(
          reading(0, 0, [
            scopeReading(check, { usage: 0 }),
            scopeReading(docker, { argv: ['postgres'] })
          ])
        )
      )

      const fakeDocker = yield* makeFakeDocker([
        { id: 'a'.repeat(64), name: 'o-o-test-pg', labels: { 'o-o.test-pg': '/repos/o-o' } }
      ])

      if (setup.dockerDown === true) yield* fakeDocker.setUnavailable('unreachable')

      const repos = yield* makeFakeRepos([])
      const historyFile = yield* makeFakeHostHistoryFile(setup.saved)

      const context = yield* Layer.build(
        HostSamplerLive.pipe(
          Layer.provide(
            Layer.mergeAll(host.layer, fakeDocker.layer, repos.layer, store, historyFile.layer)
          )
        )
      )

      const sampler = Context.get(context, HostSampler)

      return { host, sampler, historyFile }
    })

  it.effect('samples at once, a second later, then every 10 s, keeping each point', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, sampler } = yield* start()

        yield* TestClock.adjust('10 millis')

        expect(Option.isNone(yield* sampler.latest)).toBe(true)

        yield* host.setScopes(
          Option.some(
            reading(1000, 32_000_000, [
              scopeReading(check, { usage: 21_000_000 }),
              scopeReading(docker, { argv: ['postgres'] })
            ])
          )
        )
        yield* TestClock.adjust('1 second')

        const latest = Option.getOrUndefined(yield* sampler.latest)

        expect(latest?.cores).toBe(32)
        expect(latest?.scopes.map(item => [item.path, item.cores, item.labels])).toEqual([
          [check, 21, {}],
          [docker, 0, { 'o-o.test-pg': '/repos/o-o' }]
        ])
        expect((yield* sampler.history).points.map(point => point.cores)).toEqual([32])

        yield* host.setScopes(
          Option.some(reading(11_000, 42_000_000, [scopeReading(check, { usage: 31_000_000 })]))
        )
        yield* TestClock.adjust('10 seconds')

        expect((yield* sampler.history).points.map(point => point.cores)).toEqual([32, 1])
      })
    )
  )

  it.effect('leaves containers unlabelled while Docker is unreachable', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, sampler } = yield* start({ dockerDown: true })

        yield* host.setScopes(
          Option.some(reading(1000, 0, [scopeReading(docker, { argv: ['postgres'] })]))
        )
        yield* TestClock.adjust('1 second')

        expect(Option.getOrUndefined(yield* sampler.latest)?.scopes[0]?.labels).toEqual({})
      })
    )
  )

  const point = (at: number): HistoryPoint => ({
    at,
    cores: 3,
    load: 4,
    memory: 16 * gib,
    memoryTotal: 72 * gib,
    stall: 0,
    top: []
  })

  const minutePoint = (at: number): MinutePoint => ({
    at,
    cores: 3,
    memory: 16 * gib,
    stall: 0,
    overloaded: false
  })

  const hour = 60 * 60_000

  it.effect(
    'starts from the saved hour and day, dropping points over an hour old, minutes over a day',
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const now = 30 * hour

          yield* TestClock.setTime(now)

          const { sampler } = yield* start({
            saved: {
              points: [point(now - 61 * 60_000), point(now - 5 * 60_000), point(now - 60_000)],
              minutes: [minutePoint(now - 25 * hour), minutePoint(now - 2 * hour)]
            }
          })

          const history = yield* sampler.history

          expect(history.points.map(item => item.at)).toEqual([now - 5 * 60_000, now - 60_000])
          expect(history.minutes.map(item => item.at)).toEqual([now - 2 * hour])
        })
      )
  )

  it.effect(
    "rolls each minute up once the next one's first sample comes, the saved hour's too (a file from before the minutes)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const now = 30 * hour

          yield* TestClock.setTime(now)

          const { host, sampler } = yield* start({
            saved: { points: [point(now - 5 * 60_000), point(now - 60_000)], minutes: [] }
          })

          yield* host.setScopes(Option.some(reading(now + 1000, 32_000_000, [])))
          yield* TestClock.adjust('1 second')

          // The saved points' minutes, not the current one (now + 1 s).
          expect((yield* sampler.history).minutes.map(item => item.at)).toEqual([
            now - 5 * 60_000,
            now - 60_000
          ])

          yield* host.setScopes(Option.some(reading(now + 60_000, 32_000_000 + 60_000_000, [])))
          yield* TestClock.adjust('10 seconds')

          const { points, minutes } = yield* sampler.history
          const sampled = points.find(item => item.at === now + 1000)

          expect(minutes.map(item => item.at)).toEqual([now - 5 * 60_000, now - 60_000, now])
          // The current minute's one sample (at now + 1 s), as one minute.
          expect(minutes.at(-1)).toEqual({
            at: now,
            cores: sampled?.cores,
            memory: 16 * gib,
            stall: 0,
            overloaded: false
          })
        })
      )
  )

  it.effect('saves the hour and day once a minute when it has a new point, and when stopped', () =>
    Effect.gen(function* () {
      const historyFile = yield* Effect.scoped(
        Effect.gen(function* () {
          const started = yield* start()

          yield* TestClock.adjust('10 millis')
          yield* started.host.setScopes(Option.some(reading(1000, 32_000_000, [])))
          yield* TestClock.adjust('1 second')

          expect(yield* started.historyFile.saves).toEqual([])

          yield* TestClock.adjust('59 seconds')

          const [first, ...rest] = yield* started.historyFile.saves

          expect(rest).toEqual([])
          expect(first?.points.at(-1)?.at).toBe(1000)

          // The same reading again: nothing new, nothing written.
          yield* TestClock.adjust('1 minute')

          expect(yield* started.historyFile.saves).toHaveLength(1)

          yield* started.host.setScopes(Option.some(reading(130_000, 42_000_000, [])))
          yield* TestClock.adjust('10 seconds')

          return started.historyFile
        })
      )

      const saves = yield* historyFile.saves

      expect(saves).toHaveLength(2)
      expect(saves.at(-1)?.points.at(-1)?.at).toBe(130_000)
      // 1000's minute, rolled up with 130 000's sample; 130 000's own not yet.
      expect(saves.at(-1)?.minutes.map(item => item.at)).toEqual([0])
    })
  )

  it.effect("saves at once when asked (the signal's flush), only a point not saved yet", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { host, sampler, historyFile } = yield* start()

        yield* TestClock.adjust('10 millis')
        yield* sampler.save

        // Nothing sampled yet: nothing written.
        expect(yield* historyFile.saves).toEqual([])

        yield* host.setScopes(Option.some(reading(1000, 32_000_000, [])))
        yield* TestClock.adjust('1 second')
        yield* sampler.save
        yield* sampler.save

        expect(
          (yield* historyFile.saves).map(series => series.points.map(item => item.at))
        ).toEqual([[1000]])
      })
    )
  )
})
