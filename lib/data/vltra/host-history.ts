import { memoryStallLimit } from '@/lib/data/vltra/host-limits'
import type { HostHistory, HostMinute, HostSpike } from '@/lib/data/vltra/types'

// The sampler's last hour (DESIGN.md "Host"): one compact point per sample, kept in memory, and
// its projection by minute for the panel's graph, the minutes that stood out named by the command
// that used the most CPU in them. Pure.

/** One sample, compact: an hour of them is 360. */
export type HistoryPoint = {
  /** Epoch ms. */
  readonly at: number
  /** Cores in use, the whole machine. */
  readonly cores: number
  /** The 1-minute load average. */
  readonly load: number
  /** RAM + swap in use, bytes. */
  readonly memory: number
  /** RAM + swap, bytes. */
  readonly memoryTotal: number
  /** OpenCode's or Vltra's memory stall over the last 10 s (PSI `some`, %), the larger. */
  readonly stall: number
  /** The commands using the most CPU (`commandLabel`), at most `topCommands`, largest first. */
  readonly top: ReadonlyArray<{ readonly command: string; readonly cores: number }>
}

/** Samples kept: an hour at one every 10 s. */
export const historyLength = 360

/** Commands kept per sample to name a minute's spike. */
export const topCommands = 3

const minute = 60_000

/** Minutes the graph shows, the current one last. */
export const historyMinutes = 60

/** A minute using at least this share of the cores can be a spike. */
const spikeShare = 0.25

/** Spikes this close (minutes) are one: only the larger is named. */
const spikeGap = 10

/** At most this many spikes are named. */
const spikeCount = 2

/** Appends `point`, dropping the oldest past `historyLength`. */
export const remember = (
  points: ReadonlyArray<HistoryPoint>,
  point: HistoryPoint
): ReadonlyArray<HistoryPoint> => [...points, point].slice(-historyLength)

/** A minute with the command that used the most CPU in it (its average over the minute). */
export type MinuteTotals = HostMinute & {
  readonly top: { readonly command: string; readonly cores: number } | undefined
}

/**
 * The points by minute (epoch-aligned), oldest first, the last `historyMinutes` up to `now`'s:
 * cores, load and memory averaged, `stalled` when any sample stalled past the limit, `top` the command
 * with the most cores summed over the minute's samples (divided by them: a command in half the
 * samples counts half).
 */
export const byMinute = (
  points: ReadonlyArray<HistoryPoint>,
  now: number
): ReadonlyArray<MinuteTotals> => {
  const last = Math.floor(now / minute) * minute
  const first = last - (historyMinutes - 1) * minute

  const groups = Map.groupBy(
    points.filter(point => point.at >= first && point.at < last + minute),
    point => Math.floor(point.at / minute) * minute
  )

  return Array.from(groups, ([at, samples]): MinuteTotals => {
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
 * The minutes worth naming: at least a quarter of the cores in use, the busiest first, no two
 * within ten minutes of each other, at most two; each named by its top command.
 */
export const spikes = (
  minutes: ReadonlyArray<MinuteTotals>,
  cores: number
): ReadonlyArray<HostSpike> =>
  minutes
    .filter(item => item.top !== undefined && item.cores >= cores * spikeShare)
    .toSorted((left, right) => right.cores - left.cores || right.at - left.at)
    .reduce<ReadonlyArray<MinuteTotals>>(
      (picked, item) =>
        picked.length >= spikeCount ||
        picked.some(other => Math.abs(other.at - item.at) < spikeGap * minute)
          ? picked
          : [...picked, item],
      []
    )
    .flatMap(item =>
      item.top === undefined
        ? []
        : [{ at: item.at, command: item.top.command, cores: item.top.cores }]
    )

/** The last hour for `GET /api/vltra/host`; none before the first sample. */
export const hostHistory = (
  points: ReadonlyArray<HistoryPoint>,
  now: number,
  cores: number
): HostHistory | undefined => {
  const minutes = byMinute(points, now)
  const [first] = minutes
  const latest = points.at(-1)

  if (first === undefined || latest === undefined) return undefined

  return {
    since: points.reduce(
      (oldest, point) => (point.at >= first.at && point.at < oldest ? point.at : oldest),
      latest.at
    ),
    memoryTotal: latest.memoryTotal,
    minutes: minutes.map(({ top: _top, ...item }) => item),
    spikes: spikes(minutes, cores)
  }
}
