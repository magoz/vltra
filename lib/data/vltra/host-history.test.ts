import { describe, expect, it } from 'vitest'
import {
  byBucket,
  defaultHostRange,
  historyLength,
  hostHistory,
  hostRangeParam,
  minuteOf,
  minutesByBucket,
  minutesLength,
  rangeBuckets,
  recentSeries,
  remember,
  rollMinutes,
  spikes
} from '@/lib/data/vltra/host-history'
import type { BucketTotals, HistoryPoint, MinutePoint } from '@/lib/data/vltra/host-history'

const minute = 60_000

const gib = 2 ** 30

/** 13:22 on some day, a whole minute. */
const now = Date.UTC(2026, 11, 2, 13, 22, 30)

const thisMinute = Date.UTC(2026, 11, 2, 13, 22)

const hour = 60 * minute

const halfHour = 30 * minute

const minutePoint = (at: number, fields: Partial<MinutePoint> = {}): MinutePoint => ({
  at,
  cores: 10,
  memory: 20 * gib,
  stall: 0,
  overloaded: false,
  ...fields
})

const point = (at: number, fields: Partial<HistoryPoint> = {}): HistoryPoint => ({
  at,
  cores: 10,
  load: 12,
  memory: 20 * gib,
  memoryTotal: 124 * gib,
  stall: 0,
  top: [],
  ...fields
})

describe('the hour kept', () => {
  it('keeps the last 360 samples', () => {
    const points = Array.from({ length: historyLength }, (_, index) => point(index))

    const next = remember(points, point(historyLength))

    expect(next).toHaveLength(historyLength)
    expect(next[0]?.at).toBe(1)
    expect(next.at(-1)?.at).toBe(historyLength)
  })

  it('drops points over an hour older than the new one (a gap while Vltra was down)', () => {
    const next = remember([point(now - 61 * minute), point(now - 59 * minute)], point(now))

    expect(next.map(item => item.at)).toEqual([now - 59 * minute, now])
  })

  it('keeps of the saved points the last hour, of the minutes the last day, oldest first, none from the future', () => {
    const saved = [
      point(now - 30 * minute),
      point(now - 61 * minute),
      point(now - 2 * minute),
      point(now + minute)
    ]

    const minutes = [
      minutePoint(thisMinute - 3 * minute),
      minutePoint(thisMinute - 25 * hour),
      minutePoint(thisMinute - 23 * hour),
      minutePoint(thisMinute + minute)
    ]

    const kept = recentSeries({ points: saved, minutes }, now)

    expect(kept.points.map(item => item.at)).toEqual([now - 30 * minute, now - 2 * minute])
    expect(kept.minutes.map(item => item.at)).toEqual([
      thisMinute - 23 * hour,
      thisMinute - 3 * minute
    ])
  })
})

describe('the day kept, a point a minute', () => {
  it("averages a minute's samples, its largest stall, whether its load reached the cores, its top command", () => {
    const samples = [
      point(thisMinute + 5_000, {
        cores: 30,
        load: 40,
        memory: 30 * gib,
        top: [
          { command: 'models:check', cores: 21 },
          { command: 'test:e2e', cores: 5 }
        ]
      }),
      point(thisMinute + 15_000, {
        cores: 10,
        load: 30,
        stall: 6,
        top: [{ command: 'test:e2e', cores: 9 }]
      }),
      point(thisMinute + 25_000, {
        cores: 20,
        load: 20,
        memory: 40 * gib,
        stall: 2,
        top: [{ command: 'test:e2e', cores: 8 }]
      })
    ]

    expect(minuteOf(thisMinute, samples, 32)).toEqual({
      at: thisMinute,
      cores: 20,
      memory: 30 * gib,
      stall: 6,
      overloaded: false,
      // test:e2e: 22 cores over 3 samples beats models:check's 21 in one; two decimals.
      top: { command: 'test:e2e', cores: 7.33 }
    })
    expect(minuteOf(thisMinute, samples, 30).overloaded).toBe(true)
    expect(minuteOf(thisMinute, [point(thisMinute)], 32)).not.toHaveProperty('top')
  })

  it('rolls up each whole minute once it ends, the current one not yet, gaps left out', () => {
    const points = [
      point(thisMinute - 3 * minute + 10_000, { cores: 4 }),
      point(thisMinute - 3 * minute + 20_000, { cores: 8 }),
      point(thisMinute - minute + 10_000, { cores: 12 }),
      point(thisMinute + 10_000, { cores: 30 })
    ]

    const rolled = rollMinutes([], points, now, 32)

    expect(rolled.map(item => [(item.at - thisMinute) / minute, item.cores])).toEqual([
      [-3, 6],
      [-1, 12]
    ])

    // Again with the same points: nothing new. The next minute's first sample rolls this one.
    expect(rollMinutes(rolled, points, now, 32)).toEqual(rolled)

    const next = rollMinutes(
      rolled,
      [...points, point(thisMinute + minute + 5_000)],
      thisMinute + minute + 5_000,
      32
    )

    expect(next.map(item => (item.at - thisMinute) / minute)).toEqual([-3, -1, 0])
    expect(next.at(-1)?.cores).toBe(30)
  })

  it('rolls up the saved hour of a file from before the minutes; keeps a day, at most 1440', () => {
    const legacy = Array.from({ length: 6 }, (_, index) =>
      point(thisMinute - 50 * minute + index * 10_000)
    )

    expect(rollMinutes([], legacy, now, 32).map(item => item.at)).toEqual([
      thisMinute - 50 * minute
    ])

    const day = Array.from({ length: minutesLength + 10 }, (_, index) =>
      minutePoint(thisMinute - (minutesLength + 10 - index) * minute)
    )

    const kept = rollMinutes(day, [], now, 32)

    expect(kept).toHaveLength(minutesLength - 1)
    expect(kept[0]?.at).toBe(thisMinute - (minutesLength - 1) * minute)
  })
})

const hourBars = rangeBuckets['1h']

describe('by bucket', () => {
  it("averages a bucket's samples; its top command by cores over all its samples", () => {
    const [only] = byBucket(
      [
        point(thisMinute + 5_000, {
          cores: 30,
          load: 40,
          memory: 30 * gib,
          top: [
            { command: 'models:check', cores: 21 },
            { command: 'test:e2e', cores: 5 }
          ]
        }),
        point(thisMinute + 15_000, {
          cores: 10,
          memory: 20 * gib,
          stall: 6,
          top: [{ command: 'test:e2e', cores: 9 }]
        }),
        point(thisMinute + 25_000, { cores: 20, top: [{ command: 'test:e2e', cores: 8 }] })
      ],
      now,
      hourBars,
      32
    )

    expect(only).toEqual({
      at: thisMinute,
      cores: 20,
      memory: (70 / 3) * gib,
      // The load averaged (40, 12, 12): under the cores.
      overloaded: false,
      stalled: true,
      // test:e2e: 22 cores over 3 samples beats models:check's 21 in one.
      top: { command: 'test:e2e', cores: 22 / 3 }
    })
  })

  it('marks a bucket overloaded when its average load reached the cores', () => {
    const [only] = byBucket(
      [point(thisMinute + 5_000, { load: 40 }), point(thisMinute + 15_000, { load: 24 })],
      now,
      hourBars,
      32
    )

    expect(only?.overloaded).toBe(true)
  })

  /** A sample every 10 s over the last 65 minutes, numbered by its age in samples (0: latest). */
  const samples = Array.from({ length: 390 }, (_, age) =>
    point(now - age * 10_000, { cores: age })
  ).toReversed()

  it.each([
    { range: '10m', bucket: 10_000, perBucket: 1 },
    { range: '30m', bucket: 30_000, perBucket: 3 },
    { range: '1h', bucket: minute, perBucket: 6 }
  ] as const)(
    'cuts $range into 60 buckets of $bucket ms, the current one last',
    ({ range, bucket, perBucket }) => {
      expect(rangeBuckets[range]).toEqual({ size: bucket, count: 60 })

      const buckets = byBucket(samples, now, rangeBuckets[range], 32)
      const last = Math.floor(now / bucket) * bucket

      expect(buckets).toHaveLength(60)
      expect(buckets.at(-1)?.at).toBe(last)
      expect(buckets[0]?.at).toBe(last - 59 * bucket)
      expect(buckets.every((item, index) => item.at === last - (59 - index) * bucket)).toBe(true)

      // A full bucket averages its samples: the oldest of the 60 holds `perBucket` of them.
      const oldest = samples.filter(
        item => item.at >= last - 59 * bucket && item.at < last - 58 * bucket
      )

      expect(oldest).toHaveLength(perBucket)
      expect(buckets[0]?.cores).toBe(oldest.reduce((sum, item) => sum + item.cores, 0) / perBucket)
    }
  )

  it('keeps the last 60 buckets up to now, oldest first, gaps left out', () => {
    const buckets = byBucket(
      [
        point(thisMinute - 60 * minute),
        point(thisMinute - 59 * minute),
        point(thisMinute - 3 * minute),
        point(thisMinute + 61 * 1000)
      ],
      now,
      hourBars,
      32
    )

    expect(buckets.map(item => (item.at - thisMinute) / minute)).toEqual([-59, -3])

    const tenSeconds = byBucket(
      [point(now - 600_000), point(now - 590_000), point(now - 31_000), point(now + 10_000)],
      now,
      rangeBuckets['10m'],
      32
    )

    expect(tenSeconds.map(item => (item.at - now) / 1000)).toEqual([-590, -40])
  })

  it("cuts the day's minutes into 48 clock half-hours, the current one last", () => {
    const dayBars = rangeBuckets['24h']

    expect(dayBars).toEqual({ size: halfHour, count: 48 })

    /** A minute every minute over the last 25 hours. */
    const minutes = Array.from({ length: 25 * 60 }, (_, index) =>
      minutePoint(thisMinute - (25 * 60 - 1 - index) * minute, { cores: index % 30 })
    )

    const buckets = minutesByBucket(minutes, now, dayBars)
    // 13:22 is in the half-hour from 13:00.
    const last = Date.UTC(2026, 11, 2, 13)

    expect(buckets).toHaveLength(48)
    expect(buckets.at(-1)?.at).toBe(last)
    expect(buckets[0]?.at).toBe(Date.UTC(2026, 11, 1, 13, 30))
    expect(buckets.every(item => new Date(item.at).getUTCMinutes() % 30 === 0)).toBe(true)
    expect(buckets.every((item, index) => item.at === last - (47 - index) * halfHour)).toBe(true)
    // A whole half-hour averages its 30 minutes (here 0 … 29 cores): 14.5.
    expect(buckets[0]?.cores).toBe(14.5)
    // The current half-hour so far: 13:00 … 13:22.
    expect(buckets.at(-1)?.cores).toBe(
      minutes
        .filter(item => item.at >= last)
        .reduce((sum, item, _index, all) => sum + item.cores / all.length, 0)
    )
  })

  it('marks a half-hour by any of its minutes; its top command by cores over all its minutes', () => {
    const from = Date.UTC(2026, 11, 2, 12, 30)

    const [only] = minutesByBucket(
      [
        minutePoint(from + minute, { top: { command: 'models:check', cores: 20 } }),
        minutePoint(from + 2 * minute, {
          overloaded: true,
          stall: 6,
          top: { command: 'test:e2e', cores: 12 }
        }),
        minutePoint(from + 3 * minute, { top: { command: 'test:e2e', cores: 12 } }),
        minutePoint(from + 4 * minute)
      ],
      now,
      rangeBuckets['24h']
    )

    expect(only).toEqual({
      at: from,
      cores: 10,
      memory: 20 * gib,
      overloaded: true,
      stalled: true,
      top: { command: 'test:e2e', cores: 6 }
    })
  })
})

const bucketTotals = (
  offset: number,
  cores: number,
  command = 'models:check',
  bucket = minute
): BucketTotals => ({
  at: thisMinute + offset * bucket,
  cores,
  memory: 0,
  overloaded: false,
  stalled: false,
  top: { command, cores: cores * 0.7 }
})

describe('spikes', () => {
  it('names the two busiest minutes past a quarter of the cores, ten minutes apart', () => {
    expect(
      spikes(
        [
          bucketTotals(-40, 20, 'test:e2e'),
          bucketTotals(-12, 40),
          bucketTotals(-11, 42),
          bucketTotals(-10, 41),
          bucketTotals(-30, 7),
          bucketTotals(-3, 30, 'vitest')
        ],
        32,
        hourBars
      )
    ).toEqual([
      { at: thisMinute - 11 * minute, command: 'models:check', cores: 42 * 0.7 },
      { at: thisMinute - 40 * minute, command: 'test:e2e', cores: 20 * 0.7 }
    ])
  })

  it.each([
    { range: '10m', bucket: 10_000, gap: '100 s' },
    { range: '30m', bucket: 30_000, gap: '5 min' }
  ] as const)('spaces $range spikes a sixth of it apart ($gap)', ({ range, bucket }) => {
    const at = (offset: number, cores: number, command?: string) =>
      bucketTotals(offset, cores, command, bucket)

    expect(
      spikes(
        [at(-30, 20, 'test:e2e'), at(-12, 40), at(-3, 39, 'vitest'), at(-2, 30, 'tsc')],
        32,
        rangeBuckets[range]
      )
    ).toEqual([
      { at: thisMinute - 12 * bucket, command: 'models:check', cores: 40 * 0.7 },
      // `vitest` 9 buckets after the first is too close; `tsc`, 10 after, is not.
      { at: thisMinute - 2 * bucket, command: 'tsc', cores: 30 * 0.7 }
    ])
  })

  it("spaces the day's spikes a sixth of it apart (4 hours: 8 half-hours)", () => {
    const at = (offset: number, cores: number, command?: string) =>
      bucketTotals(offset, cores, command, halfHour)

    expect(
      spikes(
        [at(-30, 20, 'test:e2e'), at(-12, 40), at(-5, 39, 'vitest'), at(-4, 30, 'tsc'), at(-1, 7)],
        32,
        rangeBuckets['24h']
      )
    ).toEqual([
      { at: thisMinute - 12 * halfHour, command: 'models:check', cores: 40 * 0.7 },
      // `vitest` 7 half-hours after the first is too close; `tsc`, 8 after, is not.
      { at: thisMinute - 4 * halfHour, command: 'tsc', cores: 30 * 0.7 }
    ])
  })

  it('names none on a quiet range', () => {
    expect(spikes([bucketTotals(-5, 7), bucketTotals(-4, 2)], 32, hourBars)).toEqual([])
  })
})

describe('the range for the panel', () => {
  it('says since when after a restart, the memory total and the buckets without their tops', () => {
    const history = hostHistory(
      {
        points: [
          point(thisMinute - 20 * minute + 40_000),
          point(thisMinute - 20 * minute + 50_000, { top: [{ command: 'tsc', cores: 12 }] }),
          point(thisMinute, { cores: 30, memoryTotal: 126 * gib })
        ],
        minutes: []
      },
      now,
      32,
      '1h'
    )

    expect(history).toEqual({
      range: '1h',
      bucket: minute,
      count: 60,
      since: thisMinute - 20 * minute + 40_000,
      memoryTotal: 126 * gib,
      buckets: [
        {
          at: thisMinute - 20 * minute,
          cores: 10,
          memory: 20 * gib,
          overloaded: false,
          stalled: false
        },
        { at: thisMinute, cores: 30, memory: 20 * gib, overloaded: false, stalled: false }
      ],
      spikes: [{ at: thisMinute - 20 * minute, command: 'tsc', cores: 6 }]
    })
  })

  it('takes only the last 10 minutes for 10m, since its oldest sample in them', () => {
    const history = hostHistory(
      {
        points: [
          point(now - 20 * minute),
          point(now - 9 * minute, { cores: 12, top: [{ command: 'vitest', cores: 9 }] }),
          point(now)
        ],
        minutes: []
      },
      now,
      32,
      '10m'
    )

    expect(history?.bucket).toBe(10_000)
    expect(history?.count).toBe(60)
    expect(history?.since).toBe(now - 9 * minute)
    expect(history?.buckets.map(item => item.at)).toEqual([now - 9 * minute, now])
    expect(history?.spikes).toEqual([{ at: now - 9 * minute, command: 'vitest', cores: 9 }])
  })

  it('draws the day from the minutes and the samples not rolled up yet, since its oldest minute', () => {
    const history = hostHistory(
      {
        points: [
          point(thisMinute - minute + 10_000, { cores: 8 }),
          point(thisMinute + 10_000, { cores: 28, top: [{ command: 'models:check', cores: 24 }] }),
          point(thisMinute + 20_000, { cores: 28, top: [{ command: 'models:check', cores: 24 }] })
        ],
        minutes: [
          minutePoint(Date.UTC(2026, 11, 2, 9, 12), {
            cores: 20,
            top: { command: 'test:e2e', cores: 14 }
          }),
          minutePoint(thisMinute - minute, { cores: 8 })
        ]
      },
      now,
      32,
      '24h'
    )

    expect(history?.range).toBe('24h')
    expect(history?.bucket).toBe(halfHour)
    expect(history?.count).toBe(48)
    expect(history?.since).toBe(Date.UTC(2026, 11, 2, 9, 12))
    expect(history?.memoryTotal).toBe(124 * gib)
    expect(history?.buckets.map(item => [item.at, item.cores])).toEqual([
      [Date.UTC(2026, 11, 2, 9), 20],
      // 13:21 (8) from the minutes and 13:22 (28) from its samples.
      [Date.UTC(2026, 11, 2, 13), 18]
    ])
    expect(history?.spikes).toEqual([
      { at: Date.UTC(2026, 11, 2, 9), command: 'test:e2e', cores: 14 },
      { at: Date.UTC(2026, 11, 2, 13), command: 'models:check', cores: 12 }
    ])
  })

  it('is none before the first sample', () => {
    expect(hostHistory({ points: [], minutes: [] }, now, 32, '1h')).toBeUndefined()
    expect(hostHistory({ points: [], minutes: [] }, now, 32, '24h')).toBeUndefined()
  })
})

describe('the range asked for', () => {
  it('reads ?range=, 10 minutes when absent, none when unknown', () => {
    expect(defaultHostRange).toBe('10m')
    expect(hostRangeParam('10m')).toBe('10m')
    expect(hostRangeParam('30m')).toBe('30m')
    expect(hostRangeParam('1h')).toBe('1h')
    expect(hostRangeParam('24h')).toBe('24h')
    expect(hostRangeParam(null)).toBe('10m')
    expect(hostRangeParam('')).toBeUndefined()
    expect(hostRangeParam('2h')).toBeUndefined()
    expect(hostRangeParam('1H')).toBeUndefined()
    expect(hostRangeParam('24H')).toBeUndefined()
  })
})
