import { homePath } from '@/lib/data/vltra/projects-view'
import type { HostConsumer, HostSpace, HostSummary } from '@/lib/data/vltra/types'

// The host's load as the desktop header, its panel and the phone's meter and sheet show it. Pure;
// the summary comes from `GET /api/vltra/host` (`use-host.ts`).

/**
 * Tasks stalled on memory this share of the last minute (PSI `some` avg60, %) means the machine is
 * swapping enough to slow the agents: the header names swap instead of RAM, in red.
 */
export const memoryStallLimit = 5

/** CPU as the load over the cores (`93%`; past 100% when tasks queue for a core). */
export const cpuPercent = (host: HostSummary): number =>
  host.cores > 0 ? (host.load.one / host.cores) * 100 : 0

/** As many runnable tasks as cores, over the last minute: every core busy, the rest queue. */
export const cpuOverloaded = (host: HostSummary): boolean => host.load.one >= host.cores

/** Whether tasks stall on memory (`memoryStallLimit`). */
export const memoryStalled = (host: HostSummary): boolean =>
  (host.memoryPressure?.some ?? 0) >= memoryStallLimit

export const spacePercent = (space: HostSpace): number =>
  space.total > 0 ? (space.used / space.total) * 100 : 0

/**
 * The one memory figure that matters now: RAM, or swap while tasks stall on memory (red then).
 * Stalled without swap: RAM, red. None without a memory reading.
 */
export const memoryHeadline = (
  host: HostSummary
):
  | { readonly label: 'RAM' | 'swap'; readonly percent: number; readonly bad: boolean }
  | undefined => {
  const stalled = memoryStalled(host)

  if (stalled && host.swap !== undefined) {
    return { label: 'swap', percent: spacePercent(host.swap), bad: true }
  }

  return host.memory === undefined
    ? undefined
    : { label: 'RAM', percent: spacePercent(host.memory), bad: stalled }
}

const gibibyte = 2 ** 30

/** Bytes in GB (GiB, as `free -h` and the design count): `62`, `4.4`, `0.8`. */
export const gigabytes = (bytes: number): string => {
  const value = bytes / gibibyte

  return value >= 10 ? `${Math.round(value)}` : value.toFixed(1)
}

/** `28 / 62 GB`. */
export const spaceText = (space: HostSpace): string =>
  `${gigabytes(space.used)} / ${gigabytes(space.total)} GB`

/** A group's memory: `4.4 GB`, or `85 MB` under a tenth of one. */
export const memoryText = (bytes: number): string =>
  bytes >= gibibyte / 10 ? `${gigabytes(bytes)} GB` : `${Math.round(bytes / 2 ** 20)} MB`

/** A group's CPU: `0.4` under one core, `1.5 cores`, `19 cores` from ten. */
export const coresText = (cores: number): string =>
  cores < 1 ? cores.toFixed(1) : `${cores >= 10 ? Math.round(cores) : cores.toFixed(1)} cores`

/** `up 32 days`, `up 5 h`, `up 12 min`. */
export const uptimeText = (seconds: number): string => {
  const days = Math.floor(seconds / 86_400)

  if (days >= 1) return `up ${days} ${days === 1 ? 'day' : 'days'}`

  const hours = Math.floor(seconds / 3600)

  return hours >= 1 ? `up ${hours} h` : `up ${Math.max(1, Math.floor(seconds / 60))} min`
}

const loadFigure = (value: number) => value.toFixed(1)

/** Under CPU: `load 29.6 · 22.7 · 18.4 (1, 5, 15 min); waited for a CPU 10% of the time`. */
export const cpuNote = (host: HostSummary): string => {
  const load = `load ${[host.load.one, host.load.five, host.load.fifteen].map(loadFigure).join(' · ')} (1, 5, 15 min)`

  return host.cpuPressure === undefined
    ? load
    : `${load}; waited for a CPU ${Math.round(host.cpuPressure.some)}% of the time`
}

/** Under swap (or RAM without swap) while stalled: why the figure is red. */
export const stallNote = (host: HostSummary): string | undefined =>
  memoryStalled(host)
    ? `${host.swap === undefined ? 'short of memory' : 'swapping'}: tasks stalled on memory ${Math.round(host.memoryPressure?.some ?? 0)}% of the time`
    : undefined

/** `workerd ×2`. */
export const consumerName = (consumer: HostConsumer): string =>
  consumer.processes > 1 ? `${consumer.name} ×${consumer.processes}` : consumer.name

/**
 * A group's second line: `o-o · fix/lost-send-ack · <its session's title>` (`no session` when none
 * lives there), `OpenCode itself`, `Vltra itself`, the folder, or `another user's` when unreadable.
 */
export const placeText = (consumer: HostConsumer): string => {
  const place = consumer.place

  switch (place.kind) {
    case 'opencode':
      return 'OpenCode itself'
    case 'vltra':
      return 'Vltra itself'
    case 'directory':
      return homePath(place.directory)
    case 'unknown':
      return "another user's"
    case 'checkout':
      return [
        place.repo,
        place.branch ?? 'detached',
        place.session === undefined ? 'no session' : (place.session.title ?? 'untitled session')
      ].join(' · ')
  }
}
