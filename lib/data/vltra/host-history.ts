import { Option, Schema } from 'effect'
import { memoryStallLimit } from '@/lib/data/vltra/host-limits'
import { HostRange } from '@/lib/data/vltra/types'
import type { HostBucket, HostHistory, HostSpike } from '@/lib/data/vltra/types'

// The sampler's last hour (DESIGN.md "Host"): one compact point per sample, kept in memory (and in
// a file, so a restart keeps it), and its projection for the panel's graph: the last 10 minutes,
// 30 minutes or hour in 60 buckets, the buckets that stood out named by the command that used the
// most CPU in them. Pure.

/** One sample, compact: an hour of them is 360. Also the history file's shape (`HostHistoryFile`). */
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
  top: Schema.Array(Schema.Struct({ command: Schema.String, cores: Schema.Number }))
})

export type HistoryPoint = typeof HistoryPoint.Type

/** Samples kept: an hour at one every 10 s. */
export const historyLength = 360

/** Commands kept per sample to name a minute's spike. */
export const topCommands = 3

const minute = 60_000

/** Minutes of points kept: the longest range. */
export const historyMinutes = 60

/** Buckets the graph shows, whatever the range, the current one last. */
export const historyBuckets = 60

/** A bucket using at least this share of the cores can be a spike. */
const spikeShare = 0.25

/** Spikes this close (buckets: a sixth of the range) are one: only the larger is named. */
const spikeGap = historyBuckets / 6

/** At most this many spikes are named. */
const spikeCount = 2

/**
 * The saved points still worth keeping at `now`: within the last hour (none from the future: a
 * clock set back), oldest first, at most `historyLength`. The minutes Vltra was down stay empty.
 */
export const recentPoints = (
  points: ReadonlyArray<HistoryPoint>,
  now: number
): ReadonlyArray<HistoryPoint> =>
  points
    .filter(point => point.at > now - historyMinutes * minute && point.at <= now)
    .toSorted((left, right) => left.at - right.at)
    .slice(-historyLength)

/** Appends `point`, dropping points over an hour older and the oldest past `historyLength`. */
export const remember = (
  points: ReadonlyArray<HistoryPoint>,
  point: HistoryPoint
): ReadonlyArray<HistoryPoint> =>
  [...points.filter(item => item.at > point.at - historyMinutes * minute), point].slice(
    -historyLength
  )

/** Each range's bucket, ms: 60 bars of 10 s, 30 s or a minute. */
export const rangeBucket: Readonly<Record<HostRange, number>> = {
  '10m': 10_000,
  '30m': 30_000,
  '1h': minute
}

/** The graph's range when the browser asks for none. */
export const defaultHostRange: HostRange = '1h'

const decodeRange = Schema.decodeUnknownOption(HostRange)

/** `?range=` of `GET /api/vltra/host/usage`: absent, the hour; unknown, none (a 400). */
export const hostRangeParam = (value: string | null): HostRange | undefined =>
  value === null ? defaultHostRange : Option.getOrUndefined(decodeRange(value))

/** A bucket with the command that used the most CPU in it (its average over the bucket). */
export type BucketTotals = HostBucket & {
  readonly top: { readonly command: string; readonly cores: number } | undefined
}

/**
 * The points by bucket of `bucket` ms (epoch-aligned), oldest first, the last `historyBuckets` up
 * to `now`'s: cores, load and memory averaged, `stalled` when any sample stalled past the limit,
 * `top` the command with the most cores summed over the bucket's samples (divided by them: a
 * command in half the samples counts half).
 */
export const byBucket = (
  points: ReadonlyArray<HistoryPoint>,
  now: number,
  bucket: number
): ReadonlyArray<BucketTotals> => {
  const last = Math.floor(now / bucket) * bucket
  const first = last - (historyBuckets - 1) * bucket

  const groups = Map.groupBy(
    points.filter(point => point.at >= first && point.at < last + bucket),
    point => Math.floor(point.at / bucket) * bucket
  )

  return Array.from(groups, ([at, samples]): BucketTotals => {
    const count = samples.length
    const commands = new Map<string, number>()

    for (const sample of samples) {
      for (const item of sample.top) {
        commands.set(item.command, (commands.get(item.command) ?? 0) + item.cores)
      }
    }

    const top = Array.from(commands).reduce<{ command: string; cores: number } | undefined>(
      (best, [command, cores]) =>
        best === undefined || cores / count > best.cores ? { command, cores: cores / count } : best,
      undefined
    )

    return {
      at,
      cores: samples.reduce((sum, sample) => sum + sample.cores, 0) / count,
      load: samples.reduce((sum, sample) => sum + sample.load, 0) / count,
      memory: samples.reduce((sum, sample) => sum + sample.memory, 0) / count,
      stalled: samples.some(sample => sample.stall >= memoryStallLimit),
      top
    }
  }).toSorted((left, right) => left.at - right.at)
}

/**
 * The buckets worth naming: at least a quarter of the cores in use, the busiest first, no two
 * within a sixth of the range (`spikeGap` buckets of `bucket` ms) of each other, at most two; each
 * named by its top command.
 */
export const spikes = (
  buckets: ReadonlyArray<BucketTotals>,
  cores: number,
  bucket: number
): ReadonlyArray<HostSpike> =>
  buckets
    .filter(item => item.top !== undefined && item.cores >= cores * spikeShare)
    .toSorted((left, right) => right.cores - left.cores || right.at - left.at)
    .reduce<ReadonlyArray<BucketTotals>>(
      (picked, item) =>
        picked.length >= spikeCount ||
        picked.some(other => Math.abs(other.at - item.at) < spikeGap * bucket)
          ? picked
          : [...picked, item],
      []
    )
    .flatMap(item =>
      item.top === undefined
        ? []
        : [{ at: item.at, command: item.top.command, cores: item.top.cores }]
    )

/** `range` for the panel's graph (`GET /api/vltra/host/usage`); none before the first sample. */
export const hostHistory = (
  points: ReadonlyArray<HistoryPoint>,
  now: number,
  cores: number,
  range: HostRange
): HostHistory | undefined => {
  const bucket = rangeBucket[range]
  const buckets = byBucket(points, now, bucket)
  const [first] = buckets
  const latest = points.at(-1)

  if (first === undefined || latest === undefined) return undefined

  return {
    range,
    bucket,
    since: points.reduce(
      (oldest, point) => (point.at >= first.at && point.at < oldest ? point.at : oldest),
      latest.at
    ),
    memoryTotal: latest.memoryTotal,
    buckets: buckets.map(({ top: _top, ...item }) => item),
    spikes: spikes(buckets, cores, bucket)
  }
}
