import { describe, expect, it } from 'vitest'
import {
  byBucket,
  historyBuckets,
  historyLength,
  hostHistory,
  hostRangeParam,
  rangeBucket,
  recentPoints,
  remember,
  spikes
} from '@/lib/data/vltra/host-history'
import type { BucketTotals, HistoryPoint } from '@/lib/data/vltra/host-history'

const minute = 60_000

const gib = 2 ** 30

/** 13:22 on some day, a whole minute. */
const now = Date.UTC(2026, 11, 2, 13, 22, 30)

const thisMinute = Date.UTC(2026, 11, 2, 13, 22)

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

  it('keeps of the saved points the last hour only, oldest first, none from the future', () => {
    const saved = [
      point(now - 30 * minute),
      point(now - 61 * minute),
      point(now - 2 * minute),
      point(now + minute)
    ]

    expect(recentPoints(saved, now).map(item => item.at)).toEqual([
      now - 30 * minute,
      now - 2 * minute
    ])
  })
})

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
      minute
    )

    expect(only).toEqual({
      at: thisMinute,
      cores: 20,
      load: (40 + 12 + 12) / 3,
      memory: (70 / 3) * gib,
      stalled: true,
      // test:e2e: 22 cores over 3 samples beats models:check's 21 in one.
      top: { command: 'test:e2e', cores: 22 / 3 }
    })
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
      expect(rangeBucket[range]).toBe(bucket)

      const buckets = byBucket(samples, now, bucket)
      const last = Math.floor(now / bucket) * bucket

      expect(buckets).toHaveLength(historyBuckets)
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
      minute
    )

    expect(buckets.map(item => (item.at - thisMinute) / minute)).toEqual([-59, -3])

    const tenSeconds = byBucket(
      [point(now - 600_000), point(now - 590_000), point(now - 31_000), point(now + 10_000)],
      now,
      10_000
    )

    expect(tenSeconds.map(item => (item.at - now) / 1000)).toEqual([-590, -40])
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
  load: cores,
  memory: 0,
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
        minute
      )
    ).toEqual([
      { at: thisMinute - 11 * minute, command: 'models:check', cores: 42 * 0.7 },
      { at: thisMinute - 40 * minute, command: 'test:e2e', cores: 20 * 0.7 }
    ])
  })

  it.each([
    { range: '10m', bucket: 10_000, gap: '100 s' },
    { range: '30m', bucket: 30_000, gap: '5 min' }
  ] as const)('spaces $range spikes a sixth of it apart ($gap)', ({ bucket }) => {
    const at = (offset: number, cores: number, command?: string) =>
      bucketTotals(offset, cores, command, bucket)

    expect(
      spikes(
        [at(-30, 20, 'test:e2e'), at(-12, 40), at(-3, 39, 'vitest'), at(-2, 30, 'tsc')],
        32,
        bucket
      )
    ).toEqual([
      { at: thisMinute - 12 * bucket, command: 'models:check', cores: 40 * 0.7 },
      // `vitest` 9 buckets after the first is too close; `tsc`, 10 after, is not.
      { at: thisMinute - 2 * bucket, command: 'tsc', cores: 30 * 0.7 }
    ])
  })

  it('names none on a quiet range', () => {
    expect(spikes([bucketTotals(-5, 7), bucketTotals(-4, 2)], 32, minute)).toEqual([])
  })
})

describe('the range for the panel', () => {
  it('says since when after a restart, the memory total and the buckets without their tops', () => {
    const history = hostHistory(
      [
        point(thisMinute - 20 * minute + 40_000),
        point(thisMinute - 20 * minute + 50_000, { top: [{ command: 'tsc', cores: 12 }] }),
        point(thisMinute, { cores: 30, memoryTotal: 126 * gib })
      ],
      now,
      32,
      '1h'
    )

    expect(history).toEqual({
      range: '1h',
      bucket: minute,
      since: thisMinute - 20 * minute + 40_000,
      memoryTotal: 126 * gib,
      buckets: [
        { at: thisMinute - 20 * minute, cores: 10, load: 12, memory: 20 * gib, stalled: false },
        { at: thisMinute, cores: 30, load: 12, memory: 20 * gib, stalled: false }
      ],
      spikes: [{ at: thisMinute - 20 * minute, command: 'tsc', cores: 6 }]
    })
  })

  it('takes only the last 10 minutes for 10m, since its oldest sample in them', () => {
    const history = hostHistory(
      [
        point(now - 20 * minute),
        point(now - 9 * minute, { cores: 12, top: [{ command: 'vitest', cores: 9 }] }),
        point(now)
      ],
      now,
      32,
      '10m'
    )

    expect(history?.bucket).toBe(10_000)
    expect(history?.since).toBe(now - 9 * minute)
    expect(history?.buckets.map(item => item.at)).toEqual([now - 9 * minute, now])
    expect(history?.spikes).toEqual([{ at: now - 9 * minute, command: 'vitest', cores: 9 }])
  })

  it('is none before the first sample', () => {
    expect(hostHistory([], now, 32, '1h')).toBeUndefined()
  })
})

describe('the range asked for', () => {
  it('reads ?range=, the hour when absent, none when unknown', () => {
    expect(hostRangeParam('10m')).toBe('10m')
    expect(hostRangeParam('30m')).toBe('30m')
    expect(hostRangeParam('1h')).toBe('1h')
    expect(hostRangeParam(null)).toBe('1h')
    expect(hostRangeParam('')).toBeUndefined()
    expect(hostRangeParam('2h')).toBeUndefined()
    expect(hostRangeParam('1H')).toBeUndefined()
  })
})
