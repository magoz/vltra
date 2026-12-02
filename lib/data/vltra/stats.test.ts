import { describe, expect, it } from '@effect/vitest'
import { DateTime, Deferred, Effect, Fiber, Layer, Option, Schema } from 'effect'
import * as TestClock from 'effect/testing/TestClock'
import { fromSnapshot } from '@/lib/data/vltra/model'
import type { OpenCodeSnapshot } from '@/lib/data/vltra/model'
import {
  noActivity,
  periodWindow,
  previousWindow,
  projectsByActivity,
  settledAfter,
  sharedFor,
  Stats,
  StatsLive,
  statsActivity,
  statsBuckets,
  statsUnit
} from '@/lib/data/vltra/stats'
import { buildSnapshot } from '@/lib/data/vltra/snapshot'
import { StatsPeriod } from '@/lib/data/vltra/stats-period'
import { makeVltraStore, VltraStore } from '@/lib/data/vltra/store'
import { sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import { HoursRead, HoursTooLong } from '@/lib/data/vltra/types'
import type { SessionStats } from '@/lib/data/vltra/types'
import { emptySnapshot, makeFakeOpenCode } from '@/lib/services/opencode/testing/fake-opencode'
import type { FakeCall, FakeOpenCode } from '@/lib/services/opencode/testing/fake-opencode'
import { OpenCodeRejectedError } from '@/lib/services/opencode/errors'
import type { StatsInput } from '@/lib/services/opencode/service'

const madrid = Option.getOrThrow(DateTime.zoneMakeNamed('Europe/Madrid'))

const hour = 60 * 60 * 1000

const day = 24 * hour

/** Tue Oct 6 2026, 12:30 in Madrid (UTC+2). */
const now = Date.UTC(2026, 9, 6, 10, 30)

/** Midnight in Madrid at the start of a day of October 2026 (before the 25th: UTC+2). */
const madridMidnight = (day: number) =>
  day <= 25 ? Date.UTC(2026, 9, day - 1, 22) : Date.UTC(2026, 9, day - 1, 23)

/** Sep 30, 00:00 in Madrid: the 7d range's first day. */
const weekStart = Date.UTC(2026, 8, 29, 22)

const preset = (value: '24h' | '7d' | '30d' | '90d' | 'all') =>
  StatsPeriod.Preset({ preset: value })

describe('stats windows', () => {
  it('cuts presets back from now: 24 hours, or today and the days before it from midnight', () => {
    expect(periodWindow(preset('24h'), now, madrid)).toEqual(
      Option.some({ from: now - 24 * hour, to: now })
    )

    // Oct 6 minus six days: Sep 30, 00:00 in Madrid.
    expect(periodWindow(preset('7d'), now, madrid)).toEqual(
      Option.some({ from: Date.UTC(2026, 8, 29, 22), to: now })
    )

    expect(periodWindow(preset('all'), now, madrid)).toEqual(
      Option.some({ from: undefined, to: now })
    )
  })

  it('days run from the first midnight to the end of the last, never past now', () => {
    expect(
      periodWindow(StatsPeriod.Days({ from: '2026-10-01', to: '2026-10-03' }), now, madrid)
    ).toEqual(Option.some({ from: madridMidnight(1), to: madridMidnight(4) }))

    expect(
      periodWindow(StatsPeriod.Days({ from: '2026-10-05', to: '2026-10-09' }), now, madrid)
    ).toEqual(Option.some({ from: madridMidnight(5), to: now }))

    expect(
      periodWindow(StatsPeriod.Days({ from: '2026-02-30', to: '2026-03-01' }), now, madrid)
    ).toEqual(Option.none())
  })

  it('picks hours up to two days, days up to 92, then weeks', () => {
    expect(statsUnit(0, 48 * hour)).toBe('hour')
    expect(statsUnit(0, 48 * hour + 1)).toBe('day')
    expect(statsUnit(0, 92 * 24 * hour)).toBe('day')
    expect(statsUnit(0, 93 * 24 * hour)).toBe('week')
  })

  it('cuts buckets at local boundaries, clipping the first and last', () => {
    expect(statsBuckets(now - 2 * hour, now, 'hour', madrid)).toEqual([
      { start: now - 2 * hour, end: Date.UTC(2026, 9, 6, 9) },
      { start: Date.UTC(2026, 9, 6, 9), end: Date.UTC(2026, 9, 6, 10) },
      { start: Date.UTC(2026, 9, 6, 10), end: now }
    ])

    expect(statsBuckets(madridMidnight(4), now, 'day', madrid)).toEqual([
      { start: madridMidnight(4), end: madridMidnight(5) },
      { start: madridMidnight(5), end: madridMidnight(6) },
      { start: madridMidnight(6), end: now }
    ])
  })

  it('a day across the DST change lasts 25 hours; weeks start on Monday', () => {
    const days = statsBuckets(madridMidnight(25), madridMidnight(27), 'day', madrid)

    expect(days.map(bucket => (bucket.end - bucket.start) / hour)).toEqual([25, 24])

    // Tue Oct 6 belongs to the week of Mon Oct 5.
    expect(statsBuckets(now - hour, now, 'week', madrid)).toEqual([{ start: now - hour, end: now }])
    expect(statsBuckets(madridMidnight(4), madridMidnight(6), 'week', madrid)).toEqual([
      { start: madridMidnight(4), end: madridMidnight(5) },
      { start: madridMidnight(5), end: madridMidnight(6) }
    ])
  })
})

describe('the period before', () => {
  const before = (period: StatsPeriod, at: number) =>
    Option.flatMap(periodWindow(period, at, madrid), window =>
      previousWindow(period, window, madrid)
    )

  it('is the same number of whole days before the first, the same all day', () => {
    // 7d: Sep 30 – Oct 6, so Sep 23 – Sep 29, though Oct 6 is not over.
    const week = Option.some({ from: weekStart - 7 * day, to: weekStart })

    expect(before(preset('7d'), now)).toEqual(week)
    expect(before(preset('7d'), now + 9 * hour)).toEqual(week)
    expect(before(preset('30d'), now)).toEqual(
      Option.some({ from: Date.UTC(2026, 7, 7, 22), to: Date.UTC(2026, 8, 6, 22) })
    )

    // Oct 1 – Oct 3: Sep 28 – Sep 30.
    expect(before(StatsPeriod.Days({ from: '2026-10-01', to: '2026-10-03' }), now)).toEqual(
      Option.some({ from: madridMidnight(1) - 3 * day, to: madridMidnight(1) })
    )

    expect(before(preset('all'), now)).toEqual(Option.none())
  })

  it('for 24h, the 24 hours before the start, from its hour: the same for an hour', () => {
    const lastHour = Option.some({ from: Date.UTC(2026, 9, 4, 10), to: Date.UTC(2026, 9, 5, 10) })

    expect(before(preset('24h'), now)).toEqual(lastHour)
    expect(before(preset('24h'), now + 29 * 60_000)).toEqual(lastHour)
    expect(before(preset('24h'), now + 31 * 60_000)).toEqual(
      Option.some({ from: Date.UTC(2026, 9, 4, 11), to: Date.UTC(2026, 9, 5, 11) })
    )
  })
})

describe('active days', () => {
  const bars = (start: number, size: number, steps: ReadonlyArray<number>) =>
    steps.map((count, index) => ({ start: start + index * size, steps: count }))

  it('counts days with any step and the longest run of them', () => {
    expect(statsActivity(bars(weekStart, day, [1, 0, 3, 2, 0, 5]), 'day', 'Europe/Madrid')).toEqual(
      { unit: 'day', active: 4, streak: 2 }
    )
  })

  it("folds hours into the report zone's days", () => {
    // Oct 5 22:00 – Oct 6 01:00 in Madrid: two hours of Oct 5 (one active), one of Oct 6 (active).
    const hours = bars(madridMidnight(6) - 2 * hour, hour, [0, 4, 1])

    expect(statsActivity(hours, 'hour', 'Europe/Madrid')).toEqual({
      unit: 'day',
      active: 2,
      streak: 2
    })

    // In UTC the same hours are all Oct 5's afternoon.
    expect(statsActivity(hours, 'hour', 'UTC')).toEqual({ unit: 'day', active: 1, streak: 1 })
  })

  it('counts weeks for ranges by the week', () => {
    expect(statsActivity(bars(weekStart, 7 * day, [2, 1, 0, 1]), 'week', 'UTC')).toEqual({
      unit: 'week',
      active: 3,
      streak: 2
    })
  })
})

/** OpenCode's answer: each call's own window, with as many steps as hours in it. */
const hourlySteps = (input: StatsInput): SessionStats => ({
  ...noActivity(input.from ?? Date.UTC(2026, 9, 5, 22), input.to),
  steps: Math.floor((input.to - (input.from ?? Date.UTC(2026, 9, 5, 22))) / hour)
})

const statsCalls = (fake: FakeOpenCode) =>
  Effect.map(fake.calls, calls =>
    calls.flatMap((call: FakeCall) => (call.op === 'stats' ? [call] : []))
  )

/** A store holding the watcher's view of `snapshot` at `at` (the projects' ranking reads it). */
const storeOf = (snapshot: OpenCodeSnapshot, at: number) =>
  Layer.effect(
    VltraStore,
    Effect.gen(function* () {
      const store = yield* makeVltraStore(webUrl)

      yield* store.commit(view => ({ ...view, model: fromSnapshot(snapshot, at) }))

      return store
    })
  )

/** Past the shared answer's life, so the next read computes again. */
const later = TestClock.adjust(sharedFor)

describe('stats reports', () => {
  const report = (period: StatsPeriod, project?: string) =>
    Effect.flatMap(Stats, stats => stats.report({ period, timezone: 'Europe/Madrid', project }))

  /**
   * A test at `at` over a fake OpenCode answering `hourlySteps`, with one `StatsLive` (one cache)
   * for the whole test.
   */
  const statsTest = <E>(
    name: string,
    body: (fake: FakeOpenCode) => Effect.Effect<void, E, Stats>,
    at = now
  ) =>
    it.effect(name, () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(at)

        const fake = yield* makeFakeOpenCode()

        yield* fake.setStats(input => Effect.succeed(hourlySteps(input)))
        yield* body(fake).pipe(
          Effect.provide(StatsLive),
          Effect.provide(storeOf(emptySnapshot, at)),
          Effect.provide(fake.layer)
        )
      })
    )

  statsTest('sums the totals from day buckets read in detail, never the whole range', fake =>
    Effect.gen(function* () {
      const result = yield* report(preset('7d'), 'prj_vltra')

      expect(result.unit).toBe('day')
      expect(result.from).toBe(weekStart)
      expect(result.to).toBe(now)
      expect(result.timezone).toBe('Europe/Madrid')
      expect(result.buckets.map(bucket => bucket.steps)).toEqual([24, 24, 24, 24, 24, 24, 12])
      expect(result.totals.steps).toBe(6 * 24 + 12)
      expect(result.totals.activity).toEqual({ unit: 'day', active: 7, streak: 7 })

      // The seven whole days before, summed.
      expect(result.previous).toMatchObject({
        from: weekStart - 7 * day,
        to: weekStart,
        steps: 7 * 24
      })

      const calls = yield* statsCalls(fake)

      // Seven days and the seven before, each on its own, in detail.
      expect(calls).toHaveLength(14)
      expect(calls.every(call => call.tools === 'detail' && call.projectID === 'prj_vltra')).toBe(
        true
      )
      expect(calls.every(call => call.from !== undefined && call.to - call.from <= day)).toBe(true)
    })
  )

  statsTest('adds tools up by name and models by model', fake =>
    Effect.gen(function* () {
      const tool = (name: string, calls: number, failed: number) => ({
        name,
        calls,
        succeeded: calls - failed,
        failed,
        unfinished: 0
      })

      const tokens = { input: 1, output: 2, reasoning: 0, cacheRead: 10, cacheWrite: 0 }

      // Every day: shell twice (one failed) and read once; claude, and on Oct 6 also gpt.
      yield* fake.setStats(input =>
        Effect.succeed({
          ...hourlySteps(input),
          toolTotals: { calls: 3, succeeded: 2, failed: 1, unfinished: 0 },
          tools: [tool('shell', 2, 1), tool('read', 1, 0)],
          models: [
            { model: 'anthropic/claude', steps: 2, tokens },
            ...(input.to === now ? [{ model: 'openai/gpt', steps: 5, tokens }] : [])
          ]
        })
      )

      const { totals } = yield* report(preset('7d'))

      expect(totals.toolTotals).toEqual({ calls: 21, succeeded: 14, failed: 7, unfinished: 0 })
      expect(totals.tools).toEqual([tool('shell', 14, 7), tool('read', 7, 0)])
      expect(totals.models).toEqual([
        {
          model: 'anthropic/claude',
          steps: 14,
          tokens: { input: 7, output: 14, reasoning: 0, cacheRead: 70, cacheWrite: 0 }
        },
        { model: 'openai/gpt', steps: 5, tokens }
      ])
    })
  )

  statsTest('a refresh reads only the current bucket; another project is its own', fake =>
    Effect.gen(function* () {
      yield* report(preset('7d'))

      const first = (yield* statsCalls(fake)).length

      // Two hours on: today's bucket again; the settled days and the week before from the cache.
      yield* TestClock.adjust(2 * hour)
      yield* report(preset('7d'))

      expect((yield* statsCalls(fake)).length - first).toBe(1)

      yield* report(preset('7d'), 'prj_other')

      expect((yield* statsCalls(fake)).length - first).toBe(1 + 14)
    })
  )

  // Five minutes after an hour: the hour that just ended is too fresh to keep.
  statsTest(
    'a bucket that just ended is not cached until it settles',
    fake =>
      Effect.gen(function* () {
        yield* report(preset('24h'))
        yield* later
        yield* report(preset('24h'))

        const calls = yield* statsCalls(fake)
        const fresh = Date.UTC(2026, 9, 6, 10)

        expect(fresh > Date.UTC(2026, 9, 6, 10, 5) - settledAfter).toBe(true)
        expect(calls.filter(call => call.to === fresh)).toHaveLength(2)
        expect(calls.filter(call => call.to === Date.UTC(2026, 9, 6, 9))).toHaveLength(1)
      }),
    Date.UTC(2026, 9, 6, 10, 5)
  )

  statsTest("all time starts at OpenCode's first message, asked once", fake =>
    Effect.gen(function* () {
      const all = yield* report(preset('all'))

      // `hourlySteps` says OpenCode's first message was at Oct 6, 00:00.
      expect(all.from).toBe(Date.UTC(2026, 9, 5, 22))
      expect(all.unit).toBe('hour')
      expect(all.buckets).toHaveLength(13)
      expect(all.previous).toBeUndefined()

      const firstCalls = (calls: ReadonlyArray<StatsInput>) =>
        calls.filter(call => call.from === undefined)

      expect(firstCalls(yield* statsCalls(fake))).toEqual([
        {
          op: 'stats',
          from: undefined,
          to: now,
          projectID: undefined,
          timezone: 'UTC',
          tools: 'none'
        }
      ])

      yield* later
      yield* report(preset('all'))

      expect(firstCalls(yield* statsCalls(fake))).toHaveLength(1)

      // Days in the future need no call.
      const before = (yield* statsCalls(fake)).length
      const future = yield* report(StatsPeriod.Days({ from: '2026-10-08', to: '2026-10-09' }))

      expect(future.buckets).toEqual([])
      expect((yield* statsCalls(fake)).length).toBe(before)
    })
  )

  statsTest('all time for a project without messages is empty, not a failure', fake =>
    Effect.gen(function* () {
      yield* fake.setStats(input =>
        input.from === undefined
          ? Effect.fail(
              new OpenCodeRejectedError({
                operation: 'session.stats',
                message: 'Stats range must end after it starts'
              })
            )
          : Effect.succeed(hourlySteps(input))
      )

      const empty = yield* report(preset('all'), 'prj_quiet')

      expect(empty).toMatchObject({ from: now, to: now, buckets: [] })

      // A refused range of days is still an error.
      yield* fake.setStats(() =>
        Effect.fail(new OpenCodeRejectedError({ operation: 'session.stats', message: 'no' }))
      )

      const error = yield* Effect.flip(report(preset('7d')))

      expect(error._tag).toBe('OpenCodeRejectedError')
    })
  )

  statsTest('days that do not exist fail as a range error', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        report(StatsPeriod.Days({ from: '2026-02-30', to: '2026-03-01' }))
      )

      expect(error._tag).toBe('StatsRangeError')
    })
  )

  statsTest('reads prompts hour by hour up to 31 days, without tools', fake =>
    Effect.gen(function* () {
      const hours = yield* Effect.flatMap(Stats, stats =>
        stats.hours({ period: preset('7d'), timezone: 'Europe/Madrid', project: undefined })
      )

      if (!Schema.is(HoursRead)(hours)) return expect.unreachable('7 days fits')

      // Sep 30 00:00 to Oct 6 12:30 in Madrid: six days and 12.5 hours.
      expect(hours.hours).toHaveLength(6 * 24 + 13)
      expect(hours.hours[0]?.start).toBe(weekStart)

      const calls = yield* statsCalls(fake)

      expect(calls).toHaveLength(6 * 24 + 13)
      expect(calls.every(call => call.tools === 'none')).toBe(true)
    })
  )

  statsTest('past 31 days, and for all time, hours are too long to read', fake =>
    Effect.gen(function* () {
      const read = (period: StatsPeriod) =>
        Effect.flatMap(Stats, stats =>
          stats.hours({ period, timezone: 'Europe/Madrid', project: undefined })
        )

      expect(Schema.is(HoursTooLong)(yield* read(preset('90d')))).toBe(true)
      expect(Schema.is(HoursTooLong)(yield* read(preset('all')))).toBe(true)
      expect(Schema.is(HoursRead)(yield* read(preset('30d')))).toBe(true)
      expect(
        Schema.is(HoursTooLong)(
          yield* read(StatsPeriod.Days({ from: '2026-09-01', to: '2026-10-02' }))
        )
      ).toBe(true)
      expect((yield* statsCalls(fake)).every(call => call.to - (call.from ?? 0) <= hour)).toBe(true)
    })
  )

  statsTest('answers the same query asked at once with one read, kept by any who waits', fake =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()

      yield* fake.setStats(input => Effect.as(Deferred.await(gate), hourlySteps(input)))

      const first = yield* Effect.forkChild(report(preset('7d')))
      const second = yield* Effect.forkChild(report(preset('7d')))

      yield* TestClock.adjust(1)

      // The first browser goes away; the second still gets its answer from the same reads.
      yield* Fiber.interrupt(first)
      yield* Deferred.succeed(gate, undefined)

      const answer = yield* Fiber.join(second)

      expect(answer.totals.steps).toBe(6 * 24 + 12)
      expect(yield* statsCalls(fake)).toHaveLength(14)

      // Asked again within `sharedFor`: the same answer, no read.
      yield* report(preset('7d'))

      expect(yield* statsCalls(fake)).toHaveLength(14)
    })
  )

  statsTest('stops reading once nobody waits for the answer', fake =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()

      yield* fake.setStats(input => Effect.as(Deferred.await(gate), hourlySteps(input)))

      const only = yield* Effect.forkChild(report(preset('7d')))

      yield* TestClock.adjust(1)

      const started = (yield* statsCalls(fake)).length

      yield* Fiber.interrupt(only)
      yield* Deferred.succeed(gate, undefined)
      yield* TestClock.adjust(1)

      // The reads in flight (four at a time) and none after.
      expect(started).toBe(4)
      expect(yield* statsCalls(fake)).toHaveLength(started)
    })
  )
})

describe('prompts by project', () => {
  const ids = ['prj_a', 'prj_b', 'prj_c', 'prj_d', 'prj_e', 'prj_f']

  /** Root sessions per project: prj_f 4 active today … prj_a 1, plus prj_b's 9 long done. */
  const snapshot: OpenCodeSnapshot = {
    ...emptySnapshot,
    projects: [...ids, 'prj_quiet'].map(id => ({ id, directory: `/${id}` })),
    sessions: [
      ...ids.slice(2).flatMap((id, rank) =>
        Array.from({ length: rank + 1 }, (_, index) =>
          sessionRecord(`ses_${id}_${index}`, {
            projectID: id,
            directory: `/${id}`,
            created: now - 30 * day,
            idle: now - hour,
            outcome: 'succeeded'
          })
        )
      ),
      ...Array.from({ length: 9 }, (_, index) =>
        sessionRecord(`ses_old_${index}`, {
          projectID: 'prj_b',
          directory: '/prj_b',
          created: now - 60 * day,
          idle: now - 40 * day,
          outcome: 'succeeded'
        })
      )
    ]
  }

  it('ranks projects by root sessions active in the range', () => {
    const listed = buildSnapshot(fromSnapshot(snapshot, now), {
      connection: { status: 'connected', since: now, failures: 0 },
      webUrl,
      now
    })

    expect(projectsByActivity(listed, now - day, now)).toEqual(['prj_f', 'prj_e', 'prj_d', 'prj_c'])
    expect(projectsByActivity(listed, now - 50 * day, now - 35 * day)).toEqual(['prj_b'])
  })

  it.effect('splits prompts per bar by the top three, whatever the filter, one read each', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now)

      const fake = yield* makeFakeOpenCode(snapshot)

      // Per hour of range: prj_a 1, prj_b 2, … prj_f 6, all together 30.
      const rate = new Map(ids.map((id, index) => [id, index + 1]))

      yield* fake.setStats(input => {
        const from = input.from ?? now - 2 * hour
        const hours = Math.round((input.to - from) / hour)

        return Effect.succeed({
          ...noActivity(from, input.to),
          prompts:
            input.projectID === undefined ? 30 * hours : (rate.get(input.projectID) ?? 0) * hours
        })
      })

      const read = (period: StatsPeriod) =>
        Effect.flatMap(Stats, stats =>
          stats.promptsByProject({ period, timezone: 'Europe/Madrid', project: 'prj_a' })
        )

      const services = Layer.provideMerge(
        StatsLive,
        Layer.merge(storeOf(snapshot, now), fake.layer)
      )

      yield* Effect.gen(function* () {
        const recent = yield* read(preset('24h'))

        expect(recent.unit).toBe('hour')
        expect(recent.buckets).toHaveLength(25)
        // A whole hour: 30 prompts from all projects; the top three by sessions.
        expect(recent.buckets[1]?.prompts).toBe(30)
        expect(recent.projects.map(project => project.projectID)).toEqual([
          'prj_f',
          'prj_e',
          'prj_d'
        ])
        expect(recent.projects[0]?.prompts[1]).toBe(6)

        // No call per project to rank them: only the top three's bars (prompts alone) and all
        // projects' (in detail, the unfiltered report's).
        const calls = yield* statsCalls(fake)

        expect(new Set(calls.map(call => call.projectID))).toEqual(
          new Set([undefined, 'prj_f', 'prj_e', 'prj_d'])
        )
        expect(calls.filter(call => call.projectID === 'prj_f')).toHaveLength(25)
        expect(
          calls.every(call => call.tools === (call.projectID === undefined ? 'detail' : 'none'))
        ).toBe(true)

        // All time: from the first message.
        const all = yield* read(preset('all'))

        expect(all.from).toBe(now - 2 * hour)
        expect(all.projects).toHaveLength(3)
      }).pipe(Effect.provide(services))
    })
  )
})
