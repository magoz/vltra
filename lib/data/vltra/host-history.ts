import { Option, Schema } from 'effect'
import { memoryStallLimit } from '@/lib/data/vltra/host-limits'
import { HostRange } from '@/lib/data/vltra/types'
import type { HostBucket, HostHistory, HostSpike } from '@/lib/data/vltra/types'

// The sampler's history (DESIGN.md "Host"): the last hour as one compact point per sample, the
// last 24 hours as one per minute, kept in memory (and in a file, so a restart keeps them), and
// their projection for the panel's graph: the last 10 minutes, 30 minutes or hour in 60 buckets
// of the samples, the last 24 hours in 48 half-hours of the minutes, the buckets that stood out
// named by the command that used the most CPU in them. Pure.

/** A command and its cores (`commandLabel`). */
const CommandCores = Schema.Struct({ command: Schema.String, cores: Schema.Number })

/** One sample, compact: an hour of them is 360. */
export const HistoryPoint = Schema.Struct({
  /** Epoch ms. */
  at: Schema.Number,
  /** Cores in use, the whole machine. */
  cores: Schema.Number,
  /** The 1-minute load average. */
  load: Schema.Number,
  /** RAM + swap in use, bytes. */
  memory: Schema.Number,
  /** RAM + swap, bytes. */
  memoryTotal: Schema.Number,
  /** OpenCode's or Vltra's memory stall over the last 10 s (PSI `some`, %), the larger. */
  stall: Schema.Number,
  /** The commands using the most CPU (`commandLabel`), at most `topCommands`, largest first. */
  top: Schema.Array(CommandCores)
})

export type HistoryPoint = typeof HistoryPoint.Type

/**
 * One minute of samples, more compact still: a day of them is 1440. Only what the day's graph
 * draws: averages, the largest stall, whether the load reached the cores, the top command.
 */
export const MinutePoint = Schema.Struct({
  /** The minute's start, epoch ms. */
  at: Schema.Number,
  /** Cores in use, averaged. */
  cores: Schema.Number,
  /** RAM + swap in use, bytes, averaged. */
  memory: Schema.Number,
  /** The largest `HistoryPoint.stall` of the minute. */
  stall: Schema.Number,
  /** The minute's average load reached the cores (tasks queued for one). */
  overloaded: Schema.Boolean,
  /** The command with the most cores summed over the minute's samples (divided by them). */
  top: Schema.optional(CommandCores)
})

export type MinutePoint = typeof MinutePoint.Type

/** What the sampler keeps and saves: the last hour's samples, the last day's minutes. */
export type HistorySeries = {
  readonly points: ReadonlyArray<HistoryPoint>
  readonly minutes: ReadonlyArray<MinutePoint>
}

export const emptySeries: HistorySeries = { points: [], minutes: [] }

/** Samples kept: an hour at one every 10 s. */
export const historyLength = 360

/** Minutes kept: a day. */
export const minutesLength = 1440

/** Commands kept per sample to name a minute's spike. */
export const topCommands = 3

const minute = 60_000

const hour = 60 * minute

const day = 24 * hour

/** A bucket using at least this share of the cores can be a spike. */
const spikeShare = 0.25

/** Spikes closer than this share of the range (in buckets) are one: only the larger is named. */
const spikeSpacing = 1 / 6

/** At most this many spikes are named. */
const spikeCount = 2

/** Two decimals: enough for cores, and the file stays small. */
export const rounded = (value: number): number => Math.round(value * 100) / 100

const recent = <Item extends { readonly at: number }>(
  items: ReadonlyArray<Item>,
  now: number,
  within: number,
  length: number
): ReadonlyArray<Item> =>
  items
    .filter(item => item.at > now - within && item.at <= now)
    .toSorted((left, right) => left.at - right.at)
    .slice(-length)

/**
 * The saved series still worth keeping at `now`: points within the last hour, minutes within the
 * last day (none from the future: a clock set back), oldest first, at most `historyLength` and
 * `minutesLength`. The minutes Vltra was down stay empty.
 */
export const recentSeries = (series: HistorySeries, now: number): HistorySeries => ({
  points: recent(series.points, now, hour, historyLength),
  minutes: recent(series.minutes, now, day, minutesLength)
})

/** Appends `point`, dropping points over an hour older and the oldest past `historyLength`. */
export const remember = (
  points: ReadonlyArray<HistoryPoint>,
  point: HistoryPoint
): ReadonlyArray<HistoryPoint> =>
  [...points.filter(item => item.at > point.at - hour), point].slice(-historyLength)

const minuteStart = (at: number) => Math.floor(at / minute) * minute

const average = <Item>(items: ReadonlyArray<Item>, value: (item: Item) => number) =>
  items.reduce((sum, item) => sum + value(item), 0) / items.length

/**
 * The command with the most cores summed over `count` samples, divided by them (a command in half
 * the samples counts half).
 */
const topOver = (
  commands: ReadonlyArray<{ readonly command: string; readonly cores: number }>,
  count: number
): { readonly command: string; readonly cores: number } | undefined => {
  const summed = new Map<string, number>()

  for (const item of commands)
    summed.set(item.command, (summed.get(item.command) ?? 0) + item.cores)

  return Array.from(summed).reduce<{ command: string; cores: number } | undefined>(
    (best, [command, cores]) =>
      best === undefined || cores / count > best.cores ? { command, cores: cores / count } : best,
    undefined
  )
}

/** One minute's samples (at least one) as its point; `cores` the machine's, for the load. */
export const minuteOf = (
  at: number,
  samples: ReadonlyArray<HistoryPoint>,
  cores: number
): MinutePoint => {
  const top = topOver(
    samples.flatMap(sample => sample.top),
    samples.length
  )

  const point: MinutePoint = {
    at,
    cores: rounded(average(samples, sample => sample.cores)),
    memory: Math.round(average(samples, sample => sample.memory)),
    stall: Math.max(...samples.map(sample => sample.stall)),
    overloaded: average(samples, sample => sample.load) >= cores
  }

  // An idle minute has no top command (no key at all: the file's shorter row).
  if (top === undefined) return point

  return { ...point, top: { command: top.command, cores: rounded(top.cores) } }
}

/** The minutes of `points` after the last of `minutes` and before `until`, oldest first. */
const minutesAfter = (
  minutes: ReadonlyArray<MinutePoint>,
  points: ReadonlyArray<HistoryPoint>,
  cores: number,
  until: number
): ReadonlyArray<MinutePoint> => {
  const from = (minutes.at(-1)?.at ?? -Infinity) + minute

  return Array.from(
    Map.groupBy(
      points.filter(point => point.at >= from && point.at < until),
      point => minuteStart(point.at)
    ),
    ([at, samples]) => minuteOf(at, samples, cores)
  ).toSorted((left, right) => left.at - right.at)
}

/**
 * `minutes` with every whole minute of `points` before `now`'s rolled up after its last (the saved
 * hour after a restart included), then the last day's only, at most `minutesLength`.
 */
export const rollMinutes = (
  minutes: ReadonlyArray<MinutePoint>,
  points: ReadonlyArray<HistoryPoint>,
  now: number,
  cores: number
): ReadonlyArray<MinutePoint> =>
  [...minutes, ...minutesAfter(minutes, points, cores, minuteStart(now))]
    .filter(item => item.at > now - day)
    .slice(-minutesLength)

/** A range's bars: `count` buckets of `size` ms. */
export type RangeBars = { readonly size: number; readonly count: number }

/** Each range's bars: 60 of 10 s, 30 s or a minute; the day's 48 half-hours. */
export const rangeBuckets: Readonly<Record<HostRange, RangeBars>> = {
  '10m': { size: 10_000, count: 60 },
  '30m': { size: 30_000, count: 60 },
  '1h': { size: minute, count: 60 },
  '24h': { size: 30 * minute, count: 48 }
}

/** The graph's range when the browser asks for none (and on a first visit). */
export const defaultHostRange: HostRange = '10m'

const decodeRange = Schema.decodeUnknownOption(HostRange)

/** `?range=` of `GET /api/vltra/host/usage`: absent, the default; unknown, none (a 400). */
export const hostRangeParam = (value: string | null): HostRange | undefined =>
  value === null ? defaultHostRange : Option.getOrUndefined(decodeRange(value))

/** A bucket with the command that used the most CPU in it (its average over the bucket). */
export type BucketTotals = HostBucket & {
  readonly top: { readonly command: string; readonly cores: number } | undefined
}

/**
 * `items` by bucket of `size` ms (epoch-aligned: clock half-hours wherever the zone is off UTC by
 * whole half-hours), oldest first, the last `count` up to `now`'s; `total` sums each.
 */
const bucketsOf = <Item extends { readonly at: number }>(
  items: ReadonlyArray<Item>,
  now: number,
  { size, count }: RangeBars,
  total: (at: number, items: ReadonlyArray<Item>) => BucketTotals
): ReadonlyArray<BucketTotals> => {
  const last = Math.floor(now / size) * size
  const first = last - (count - 1) * size

  return Array.from(
    Map.groupBy(
      items.filter(item => item.at >= first && item.at < last + size),
      item => Math.floor(item.at / size) * size
    ),
    ([at, group]) => total(at, group)
  ).toSorted((left, right) => left.at - right.at)
}

/**
 * The samples by bucket: cores, memory and load averaged, `overloaded` when the load reached
 * `cores`, `stalled` when any sample stalled past the limit, `top` the command with the most cores
 * summed over the bucket's samples (divided by them: a command in half the samples counts half).
 */
export const byBucket = (
  points: ReadonlyArray<HistoryPoint>,
  now: number,
  bars: RangeBars,
  cores: number
): ReadonlyArray<BucketTotals> =>
  bucketsOf(points, now, bars, (at, samples) => ({
    at,
    cores: average(samples, sample => sample.cores),
    memory: average(samples, sample => sample.memory),
    overloaded: average(samples, sample => sample.load) >= cores,
    stalled: samples.some(sample => sample.stall >= memoryStallLimit),
    top: topOver(
      samples.flatMap(sample => sample.top),
      samples.length
    )
  }))

/**
 * The minutes by bucket: cores and memory averaged, `overloaded` and `stalled` when any minute
 * was, `top` the command with the most cores summed over the minutes' tops (divided by them).
 */
export const minutesByBucket = (
  minutes: ReadonlyArray<MinutePoint>,
  now: number,
  bars: RangeBars
): ReadonlyArray<BucketTotals> =>
  bucketsOf(minutes, now, bars, (at, group) => ({
    at,
    cores: average(group, item => item.cores),
    memory: average(group, item => item.memory),
    overloaded: group.some(item => item.overloaded),
    stalled: group.some(item => item.stall >= memoryStallLimit),
    top: topOver(
      group.flatMap(item => (item.top === undefined ? [] : [item.top])),
      group.length
    )
  }))

/**
 * The buckets worth naming: at least a quarter of the cores in use, the busiest first, no two
 * within a sixth of the range (`count` buckets of `size` ms) of each other, at most two; each
 * named by its top command.
 */
export const spikes = (
  buckets: ReadonlyArray<BucketTotals>,
  cores: number,
  { size, count }: RangeBars
): ReadonlyArray<HostSpike> =>
  buckets
    .filter(item => item.top !== undefined && item.cores >= cores * spikeShare)
    .toSorted((left, right) => right.cores - left.cores || right.at - left.at)
    .reduce<ReadonlyArray<BucketTotals>>(
      (picked, item) =>
        picked.length >= spikeCount ||
        picked.some(other => Math.abs(other.at - item.at) < count * spikeSpacing * size)
          ? picked
          : [...picked, item],
      []
    )
    .flatMap(item =>
      item.top === undefined
        ? []
        : [{ at: item.at, command: item.top.command, cores: item.top.cores }]
    )

/**
 * `range` for the panel's graph (`GET /api/vltra/host/usage`); none before the first sample. The
 * day's comes from the minutes, the current one (not rolled up yet) included.
 */
export const hostHistory = (
  series: HistorySeries,
  now: number,
  cores: number,
  range: HostRange
): HostHistory | undefined => {
  const bars = rangeBuckets[range]

  const minutes =
    range === '24h'
      ? [...series.minutes, ...minutesAfter(series.minutes, series.points, cores, Infinity)]
      : []

  const times = range === '24h' ? minutes.map(item => item.at) : series.points.map(item => item.at)

  const buckets =
    range === '24h'
      ? minutesByBucket(minutes, now, bars)
      : byBucket(series.points, now, bars, cores)

  const [first] = buckets

  if (first === undefined) return undefined

  return {
    range,
    bucket: bars.size,
    count: bars.count,
    since: times.reduce((oldest, at) => (at >= first.at && at < oldest ? at : oldest), Infinity),
    memoryTotal: series.points.at(-1)?.memoryTotal ?? 0,
    buckets: buckets.map(({ top: _top, ...item }) => item),
    spikes: spikes(buckets, cores, bars)
  }
}
