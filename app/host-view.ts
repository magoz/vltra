import { memoryStallLimit } from '@/lib/data/vltra/host-limits'
import { homePath } from '@/lib/data/vltra/projects-view'
import type { HostConsumer, HostMemoryWaits, HostSpace, HostSummary } from '@/lib/data/vltra/types'

// The host's load as the desktop header, its panel and the phone's meter and sheet show it. Pure;
// the summary comes from `GET /api/vltra/host` (`use-host.ts`).

/** CPU as the load over the cores (`93%`; past 100% when tasks queue for a core). */
export const cpuPercent = (host: HostSummary): number =>
  host.cores > 0 ? (host.load.one / host.cores) * 100 : 0

/** As many runnable tasks as cores, over the last minute: every core busy, the rest queue. */
export const cpuOverloaded = (host: HostSummary): boolean => host.load.one >= host.cores

/** Whether the machine's tasks stall on memory, any of them (`memoryStallLimit`). */
const machineStalled = (host: HostSummary): boolean =>
  (host.memoryPressure?.some ?? 0) >= memoryStallLimit

type OwnWait = { readonly who: 'OpenCode' | 'Vltra'; readonly some: number }

/** OpenCode's and Vltra's own memory stalls (their cgroups', avg60), those known; OpenCode first. */
const ownWaits = (host: HostSummary): ReadonlyArray<OwnWait> => {
  const waits = host.memoryWaits

  const opencode: ReadonlyArray<OwnWait> =
    waits?.opencode === undefined ? [] : [{ who: 'OpenCode', some: waits.opencode }]

  const vltra: ReadonlyArray<OwnWait> =
    waits?.vltra === undefined ? [] : [{ who: 'Vltra', some: waits.vltra }]

  return [...opencode, ...vltra]
}

/**
 * Whether what the owner uses is slowed by memory: OpenCode's or Vltra's cgroup stalls past the
 * limit (`memoryStallLimit`), however hungry another job is. Without their cgroups (no cgroup v2),
 * the machine's stall.
 */
export const memoryStalled = (host: HostSummary): boolean => {
  const own = ownWaits(host)

  return own.length === 0 ? machineStalled(host) : own.some(wait => wait.some >= memoryStallLimit)
}

export const spacePercent = (space: HostSpace): number =>
  space.total > 0 ? (space.used / space.total) * 100 : 0

/**
 * The one memory figure that matters now: RAM, or swap while OpenCode or Vltra stall on memory
 * (`memoryStalled`, red then). Stalled without swap: RAM, red. None without a memory reading.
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

/** `everystate ×4 (o-o · fix/lost-send-ack)`: a cgroup waiting on memory, by its program. */
export const waiterName = (waiter: NonNullable<HostMemoryWaits['other']>): string => {
  const name = waiter.processes > 1 ? `${waiter.name} ×${waiter.processes}` : waiter.name
  const place = waiter.place

  switch (place.kind) {
    case 'checkout':
      return `${name} (${place.repo} · ${place.branch ?? 'detached'})`
    case 'directory':
      return `${name} (${homePath(place.directory)})`
    case 'opencode':
      return `${name} (OpenCode)`
    case 'vltra':
      return `${name} (Vltra)`
    case 'unknown':
      return name
  }
}

const waitsText = (who: string, some: number) =>
  `${who} waits on memory ${Math.round(some)}% of the time`

/** The line under swap (or RAM without swap): who waits on memory; `bad` when it is red. */
export type StallNote = { readonly text: string; readonly bad: boolean }

/**
 * Under swap (or RAM without swap): OpenCode or Vltra stalling, red (`OpenCode waits on memory 7%
 * of the time`, then the other cgroup waiting most, when one is past the limit); else, while
 * another stalls, muted and named (`everystate ×4 (o-o · <branch>) waits on memory 16% of the time;
 * OpenCode unaffected`), or the machine's stall when none is named. Without cgroup readings, the
 * machine's stall in red, as the header judges it. Nothing while nothing stalls.
 */
export const stallNote = (host: HostSummary): StallNote | undefined => {
  const own = ownWaits(host)
  const other = host.memoryWaits?.other
  const otherText = other === undefined ? undefined : waitsText(waiterName(other), other.some)
  const machine = `tasks stalled on memory ${Math.round(host.memoryPressure?.some ?? 0)}% of the time`

  const [first] = own

  if (first === undefined) {
    return machineStalled(host)
      ? {
          text: `${host.swap === undefined ? 'short of memory' : 'swapping'}: ${machine}`,
          bad: true
        }
      : undefined
  }

  const stalled = own.filter(wait => wait.some >= memoryStallLimit)

  if (stalled.length > 0) {
    return {
      text: [
        ...stalled.map(wait => waitsText(wait.who, wait.some)),
        ...(otherText === undefined ? [] : [otherText])
      ].join('; '),
      bad: true
    }
  }

  const unaffected = `${first.who} unaffected`

  if (otherText !== undefined) return { text: `${otherText}; ${unaffected}`, bad: false }

  return machineStalled(host) ? { text: `${machine}; ${unaffected}`, bad: false } : undefined
}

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
