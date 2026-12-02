import { describe, expect, it } from 'vitest'
import {
  byMinute,
  historyLength,
  hostHistory,
  recentPoints,
  remember,
  spikes
} from '@/lib/data/vltra/host-history'
import type { HistoryPoint, MinuteTotals } from '@/lib/data/vltra/host-history'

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

describe('by minute', () => {
  it("averages a minute's samples; its top command by cores over all its samples", () => {
    const [only] = byMinute(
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
      now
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

  it('keeps the last 60 minutes up to now, oldest first, gaps left out', () => {
    const minutes = byMinute(
      [
        point(thisMinute - 60 * minute),
        point(thisMinute - 59 * minute),
        point(thisMinute - 3 * minute),
        point(thisMinute + 61 * 1000)
      ],
      now
    )

    expect(minutes.map(item => (item.at - thisMinute) / minute)).toEqual([-59, -3])
  })
})

const minuteTotals = (offset: number, cores: number, command = 'models:check'): MinuteTotals => ({
  at: thisMinute + offset * minute,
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
          minuteTotals(-40, 20, 'test:e2e'),
          minuteTotals(-12, 40),
          minuteTotals(-11, 42),
          minuteTotals(-10, 41),
          minuteTotals(-30, 7),
          minuteTotals(-3, 30, 'vitest')
        ],
        32
      )
    ).toEqual([
      { at: thisMinute - 11 * minute, command: 'models:check', cores: 42 * 0.7 },
      { at: thisMinute - 40 * minute, command: 'test:e2e', cores: 20 * 0.7 }
    ])
  })

  it('names none on a quiet hour', () => {
    expect(spikes([minuteTotals(-5, 7), minuteTotals(-4, 2)], 32)).toEqual([])
  })
})

describe('the hour for the panel', () => {
  it('says since when after a restart, the memory total and the minutes without their tops', () => {
    const history = hostHistory(
      [
        point(thisMinute - 20 * minute + 40_000),
        point(thisMinute - 20 * minute + 50_000, { top: [{ command: 'tsc', cores: 12 }] }),
        point(thisMinute, { cores: 30, memoryTotal: 126 * gib })
      ],
      now,
      32
    )

    expect(history).toEqual({
      since: thisMinute - 20 * minute + 40_000,
      memoryTotal: 126 * gib,
      minutes: [
        { at: thisMinute - 20 * minute, cores: 10, load: 12, memory: 20 * gib, stalled: false },
        { at: thisMinute, cores: 30, load: 12, memory: 20 * gib, stalled: false }
      ],
      spikes: [{ at: thisMinute - 20 * minute, command: 'tsc', cores: 6 }]
    })
  })

  it('is none before the first sample', () => {
    expect(hostHistory([], now, 32)).toBeUndefined()
  })
})
