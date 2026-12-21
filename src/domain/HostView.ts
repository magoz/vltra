import { memoryStallLimit } from './HostLimits.ts'
import { homePath } from './ProjectsView.ts'
import { HostRange } from './Vltra.ts'
import type {
  CiStatus,
  HostBucket,
  HostCommand,
  HostGroup,
  HostHistory,
  HostKind,
  HostServices,
  HostShare,
  HostSpace,
  HostSpike,
  HostSummary
} from './Vltra.ts'

// The host's load as the desktop header, its panel and the phone's meter and sheet show it. Pure;
// the summary comes from `GET /api/vltra/host`, who uses it from `/host/usage` (`use-host.ts`).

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

/** A command's memory: `4.4 GB`, or `85 MB` under a tenth of one. */
export const memoryText = (bytes: number): string =>
  bytes >= gibibyte / 10 ? `${gigabytes(bytes)} GB` : `${Math.round(bytes / 2 ** 20)} MB`

/** Cores as a figure: `21`, `5.3`, `1.0`, `0.0`. */
export const coresFigure = (cores: number): string =>
  cores >= 10 ? `${Math.round(cores)}` : cores.toFixed(1)

/** `up 32 days`, `up 5 h`, `up 12 min`. */
export const uptimeText = (seconds: number): string => {
  const days = Math.floor(seconds / 86_400)

  if (days >= 1) return `up ${days} ${days === 1 ? 'day' : 'days'}`

  const hours = Math.floor(seconds / 3600)

  return hours >= 1 ? `up ${hours} h` : `up ${Math.max(1, Math.floor(seconds / 60))} min`
}

/**
 * Beside the host's name in the panel and the sheet: `up 32 days`, then `disk 72%` with its full
 * figures on hover (`115 / 160 GB used`). Cores and RAM are the bars' (`of 32`, `of 62 GB`).
 */
export const hostFacts = (
  host: HostSummary
): {
  readonly uptime: string
  readonly disk?: { readonly text: string; readonly title: string }
} =>
  host.disk === undefined
    ? { uptime: uptimeText(host.uptime) }
    : {
        uptime: uptimeText(host.uptime),
        disk: {
          text: `disk ${Math.round(spacePercent(host.disk))}%`,
          title: `${spaceText(host.disk)} used`
        }
      }

/** How long a command has run: `40s`, `12m`, `6h`, `2d`. */
export const ageText = (seconds: number): string => {
  if (seconds < 60) return `${Math.floor(seconds)}s`

  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`

  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`

  return `${Math.floor(seconds / 86_400)}d`
}

const kindNames: Readonly<Record<HostKind, string>> = {
  'model-check': 'model checks',
  test: 'tests',
  browser: 'browsers',
  'dev-server': 'dev servers',
  build: 'builds',
  database: 'databases',
  service: 'services',
  ci: 'CI',
  other: 'other'
}

const kindTags: Readonly<Record<HostKind, string>> = {
  'model-check': 'model check',
  test: 'test',
  browser: 'browser',
  'dev-server': 'dev server',
  build: 'build',
  database: 'database',
  service: 'service',
  ci: 'CI',
  other: 'other'
}

/** A kind in the bars' captions: `model checks`. */
export const kindName = (kind: HostKind): string => kindNames[kind]

/** A command's tag: its kind (`model check`), `e2e` for an end-to-end run. */
export const kindTag = (command: Pick<HostCommand, 'kind' | 'command'>): string =>
  command.kind === 'test' && /e2e|playwright/.test(command.command) ? 'e2e' : kindTags[command.kind]

/** `pnpm test:e2e + 4 Chromes`, `chrome ×3`. */
export const commandName = (command: HostCommand): string =>
  [
    command.command,
    command.instances > 1 ? ` ×${command.instances}` : '',
    command.browsers > 0
      ? ` + ${command.browsers} ${command.browsers === 1 ? 'Chrome' : 'Chromes'}`
      : ''
  ].join('')

/** A part of a stacked bar: a kind in its ink step, the rest, the empty part or the queue. */
export type BarPart = {
  readonly key: string
  readonly value: number
  /** 1–4 the four largest kinds, 5 the others and what no cgroup accounts for. */
  readonly tone: 1 | 2 | 3 | 4 | 5 | 'empty' | 'over'
}

const tones = [1, 2, 3, 4] as const

/**
 * One stacked bar: the kinds largest first in ink steps (the fifth on, and what `used` holds beyond
 * them, as one), then the empty part up to `capacity`, then `over` (past it, red).
 */
export const barParts = (input: {
  readonly shares: ReadonlyArray<{ readonly key: string; readonly value: number }>
  readonly used: number
  readonly capacity: number
  readonly over: number
}): ReadonlyArray<BarPart> => {
  const sorted = input.shares
    .filter(share => share.value > 0)
    .toSorted((left, right) => right.value - left.value)

  const sum = sorted.reduce((total, share) => total + share.value, 0)

  const ranked = tones.flatMap((tone, index): ReadonlyArray<BarPart> => {
    const share = sorted[index]

    return share === undefined ? [] : [{ key: share.key, value: share.value, tone }]
  })

  const rest =
    sorted.slice(tones.length).reduce((total, share) => total + share.value, 0) +
    Math.max(0, input.used - sum)

  const empty = Math.max(0, input.capacity - Math.max(input.used, sum))

  return [
    ...ranked,
    ...(rest > 0 ? [{ key: 'rest', value: rest, tone: 5 as const }] : []),
    ...(empty > 0 ? [{ key: 'empty', value: empty, tone: 'empty' as const }] : []),
    ...(input.over > 0 ? [{ key: 'over', value: input.over, tone: 'over' as const }] : [])
  ]
}

/** The red part past the cores shows at most this share of them, so the kinds stay readable. */
const overShown = 0.5

/** The CPU bar: cores by kind, the cores left, the load past them in red (half the cores at most). */
export const cpuParts = (
  host: HostSummary,
  kinds: ReadonlyArray<HostShare>,
  used: number
): ReadonlyArray<BarPart> =>
  barParts({
    shares: kinds.map(share => ({ key: share.kind, value: share.cores })),
    used,
    capacity: host.cores,
    over: Math.min(host.cores * overShown, Math.max(0, host.load.one - host.cores))
  })

/**
 * Memory in use, RAM + swap (Box's swap is zram, in RAM), over RAM: the one reading the panel's
 * figure, its bar and the graph's dashed line share.
 */
const memorySpace = (host: HostSummary): HostSpace => ({
  used: (host.memory?.used ?? 0) + (host.swap?.used ?? 0),
  total: host.memory?.total ?? 0
})

/** The memory bar: RAM + swap in use by kind, over RAM (past it, the kinds fill the bar). */
export const memoryParts = (
  host: HostSummary,
  kinds: ReadonlyArray<HostShare>
): ReadonlyArray<BarPart> => {
  const space = memorySpace(host)

  return barParts({
    shares: kinds.map(share => ({ key: share.kind, value: share.memory })),
    used: space.used,
    capacity: space.total,
    over: 0
  })
}

/** One entry of a bar's legend: its tone (the bar's swatch), what it is, its figure. */
export type LegendEntry = {
  readonly key: string
  readonly tone: 1 | 2 | 3 | 4 | 5
  readonly name: string
  readonly value: number
}

const isKind = (key: string): key is HostKind => key in kindNames

/**
 * A bar's legend, in the bar's order: the kinds it draws (`rest`: everything else, `other`), each
 * at least `least`; the empty and red parts have none.
 */
export const legendEntries = (
  parts: ReadonlyArray<BarPart>,
  least: number
): ReadonlyArray<LegendEntry> =>
  parts.flatMap((part): ReadonlyArray<LegendEntry> =>
    part.tone === 'empty' || part.tone === 'over' || part.value < least
      ? []
      : [
          {
            key: part.key,
            tone: part.tone,
            name: isKind(part.key) ? kindName(part.key) : 'other',
            value: part.value
          }
        ]
  )

/** Kinds this small leave the legends. */
export const captionCores = 0.05

export const captionMemory = gibibyte / 20

/** A legend shows this many kinds on its one line, then `+2`; all of them on hover. */
export const legendShown = 3

/** A legend's one line: its first `legendShown` entries and how many more there are. */
export const legendLine = <E extends LegendEntry>(entries: ReadonlyArray<E>) => ({
  shown: entries.slice(0, legendShown),
  more: Math.max(0, entries.length - legendShown)
})

/** A legend's hover: every entry, `model checks 20 · services 0.5 · other 0.3`. */
export const legendTitle = <E extends LegendEntry>(
  entries: ReadonlyArray<E>,
  figure: (value: number, entry: E) => string
): string => entries.map(entry => `${entry.name} ${figure(entry.value, entry)}`).join(' · ')

/**
 * A block's figure on its title row: the value in ink, the rest muted (`29` ` of 32 cores`), red
 * when `bad`.
 */
export type BlockFigure = { readonly value: string; readonly rest: string; readonly bad: boolean }

/** `29 of 32 cores`: cores in use (by `usage`, else the load) of the machine's. */
export const cpuFigure = (host: HostSummary, used: number): BlockFigure => ({
  value: coresFigure(used),
  rest: ` of ${host.cores} cores`,
  bad: false
})

/**
 * `41 of 62 GB`: RAM + swap in use (`memorySpace`, one reading summed before rounding, as the
 * graph's) of RAM, red past RAM; `swap` (`20`) while a twentieth of a GB or more is in swap.
 */
export const memoryFigure = (
  host: HostSummary
): (BlockFigure & { readonly swap: string | undefined }) | undefined => {
  if (host.memory === undefined) return undefined

  const space = memorySpace(host)
  const swap = host.swap?.used ?? 0

  return {
    value: gigabytes(space.used),
    rest: ` of ${gigabytes(space.total)} GB`,
    bad: space.used > space.total,
    swap: swap >= captionMemory ? gigabytes(swap) : undefined
  }
}

/** `load 163%`: the 1-minute load over the cores; `bad` from all cores busy. */
export const loadText = (host: HostSummary) => ({
  text: `load ${Math.round(cpuPercent(host))}%`,
  bad: cpuOverloaded(host)
})

/**
 * Whether OpenCode (and Vltra) wait on memory, in red under the memory legend: `OpenCode waits on
 * memory 7%` while one stalls past the limit. Without their cgroups, the machine's stall, as the
 * header judges it. Nothing when fine.
 */
export const stallNote = (host: HostSummary): string | undefined => {
  const own = ownWaits(host)

  if (own.length === 0) {
    return machineStalled(host)
      ? `tasks wait on memory ${Math.round(host.memoryPressure?.some ?? 0)}%`
      : undefined
  }

  const stalled = own.filter(wait => wait.some >= memoryStallLimit)

  return stalled.length === 0
    ? undefined
    : stalled.map(wait => `${wait.who} waits on memory ${Math.round(wait.some)}%`).join(' · ')
}

/** A command worth a row: the rest (a `grep`, a `tail`) only counts in its group's totals. */
export const isNoticeableCommand = (command: HostCommand): boolean =>
  command.cores >= 0.05 || command.memory >= gibibyte / 10

/** A group using next to no CPU (under a twentieth of a core): it folds into the `Idle` line. */
export const isIdleGroup = (group: HostGroup): boolean => group.cores < 0.05

/** Where a command runs, under it: its branch, else its folder. */
export const commandPlace = (command: HostCommand): string | undefined =>
  command.branch ?? (command.directory === undefined ? undefined : homePath(command.directory))

/** A place's name: `legendary-10x · feat/downstream-todos-decisions`, `~/scratch`, `unknown folder`. */
export const placeName = (place: Pick<HostCommand, 'repo' | 'branch' | 'directory'>): string => {
  if (place.repo !== undefined) {
    return place.branch === undefined ? place.repo : `${place.repo} · ${place.branch}`
  }

  return place.directory === undefined ? 'unknown folder' : homePath(place.directory)
}

/** A group's title: its root session's, else its place's (`OpenCode shell · /tmp/x`). */
export const groupTitle = (group: HostGroup): string => {
  if (group.session !== undefined) return group.session.title ?? group.session.id

  return group.label === undefined ? placeName(group) : `${group.label} · ${placeName(group)}`
}

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`

/**
 * Under a group's title: `o-o · 3 sessions working · 4 commands (1 small)` (`no session` for a
 * place's); the small ones (`isNoticeableCommand`) get no row of their own.
 */
export const groupMeta = (group: HostGroup): string => {
  const commands = count(
    group.commands.reduce((sum, item) => sum + item.instances, 0),
    'command',
    'commands'
  )

  const small = group.commands.filter(command => !isNoticeableCommand(command)).length

  return [
    group.session === undefined ? undefined : group.repo,
    group.session === undefined
      ? 'no session'
      : group.working > 0
        ? `${count(group.working, 'session', 'sessions')} working`
        : 'not working',
    small > 0 ? `${commands} (${small} small)` : commands
  ]
    .filter(part => part !== undefined)
    .join(' · ')
}

/** The last part of a path: `/home/me/dev/repos/invest` → `invest`. */
const baseName = (directory: string): string =>
  directory.split('/').findLast(part => part !== '') ?? directory

/**
 * An idle group's row under `Idle` (its GB in the column beside it): its repo (else its folder's
 * name), its heaviest command and how many more: `invest pnpm dev +1`, `scratch`.
 */
export const idleText = (group: HostGroup): string => {
  const [first, ...others] = group.commands

  return [
    group.repo ?? (group.directory === undefined ? groupTitle(group) : baseName(group.directory)),
    first === undefined ? undefined : commandName(first),
    others.length > 0 ? `+${others.length}` : undefined
  ]
    .filter(part => part !== undefined)
    .join(' ')
}

/** An idle row's hover: each idle group in full, `Investor portal: pnpm dev ×2, 2.0 GB`. */
export const idleTitle = (groups: ReadonlyArray<HostGroup>): string =>
  groups
    .map(group =>
      [
        `${groupTitle(group)}:`,
        group.commands.length === 0 ? undefined : `${group.commands.map(commandName).join(', ')},`,
        memoryText(group.memory)
      ]
        .filter(part => part !== undefined)
        .join(' ')
    )
    .join('\n')

/** Local occupancy includes setup and teardown. Waiting slot units have no job. */
export const ciDetails = ({ slots, pressure }: CiStatus) => ({
  label: `CI · ${slots.occupied} ${slots.occupied === 1 ? 'slot' : 'slots'} occupied`,
  waits:
    pressure === undefined
      ? 'Pressure unavailable'
      : `I/O wait ${Math.round(pressure.io)}% · memory wait ${Math.round(pressure.memory)}%`,
  warnings: [
    slots.abandoned > 0 ? `${slots.abandoned} abandoned` : undefined,
    slots.stopping > 0 ? `${slots.stopping} stopping` : undefined,
    pressure?.throttled ? 'memory throttled' : undefined,
    slots.paused ? 'starts paused' : undefined
  ]
    .filter(Boolean)
    .join(' · ')
})

/** One row of the services list: a name, its note, cores and memory. */
export type ServiceRow = {
  readonly name: string
  readonly note?: string
  readonly cores: number
  readonly memory: number
}

/**
 * The services as rows, in a fixed order: OpenCode (its server; agents' commands are counted with
 * their sessions), Vltra, the idle test databases (kept warm on purpose), the other system services
 * (Caddy, Tailscale, Docker, Herdr…). A part with nothing is left out.
 */
export const serviceRows = (services: HostServices): ReadonlyArray<ServiceRow> =>
  [
    services.opencode === undefined ? undefined : { name: 'OpenCode', ...services.opencode },
    services.vltra === undefined ? undefined : { name: 'Vltra', ...services.vltra },
    services.databases.count === 0
      ? undefined
      : {
          name: `Test databases ×${services.databases.count}`,
          note: 'idle, kept warm',
          ...services.databases
        },
    services.others.count === 0
      ? undefined
      : {
          name: `System services ×${services.others.count}`,
          note: 'Caddy, Tailscale, Docker…',
          ...services.others
        }
  ].filter(row => row !== undefined)

/** The services' totals. */
export const servicesTotals = (services: HostServices) => {
  const parts = [services.opencode, services.vltra, services.databases, services.others]

  return {
    cores: parts.reduce((sum, part) => sum + (part?.cores ?? 0), 0),
    memory: parts.reduce((sum, part) => sum + (part?.memory ?? 0), 0)
  }
}

/** A leftover after its command: ` in legendary-10x · feat/x, 6h, 0.5 GB`. */
export const leftoverText = (command: HostCommand): string =>
  [
    ` in ${placeName(command)}`,
    command.age === undefined ? undefined : ageText(command.age),
    memoryText(command.memory)
  ]
    .filter(part => part !== undefined)
    .join(', ')

const minute = 60_000

/** Each range's label over the graph (`LAST 10 MIN`) and its choice in the picker (`10M`). */
export const rangeText: Readonly<
  Record<HostRange, { readonly label: string; readonly choice: string; readonly bar: string }>
> = {
  '10m': { label: 'Last 10 min', choice: '10m', bar: '10 s' },
  '30m': { label: 'Last 30 min', choice: '30m', bar: '30 s' },
  '1h': { label: 'Last hour', choice: '1h', bar: 'minute' },
  '24h': { label: 'Last 24 hours', choice: '24h', bar: '30 min' }
}

/** The picker's order. */
export const hostRanges: ReadonlyArray<HostRange> = HostRange.literals

/**
 * The graph's slots (`history.count`: 60, the day's 48), oldest first, the last the current
 * bucket: each the bucket's reading, or none (no sample then: before the sampler started, or a
 * gap).
 */
export const historySlots = (
  history: HostHistory,
  now: number
): ReadonlyArray<HostBucket | undefined> => {
  const last = Math.floor(now / history.bucket) * history.bucket
  const byStart = new Map(history.buckets.map(item => [item.at, item]))

  return Array.from({ length: history.count }, (_, index) =>
    byStart.get(last - (history.count - 1 - index) * history.bucket)
  )
}

/**
 * The graph's last moment: now, or the latest bucket when the page's clock (it ticks slower than
 * the sampler) has not reached it yet.
 */
export const graphEnd = (history: HostHistory, now: number): number =>
  Math.max(now, history.buckets.at(-1)?.at ?? now)

/** The start of the graph's first slot, its axis' first time. */
export const graphStart = (history: HostHistory, end: number): number =>
  Math.floor(end / history.bucket) * history.bucket - (history.count - 1) * history.bucket

/**
 * The time under the middle of the day's graph (between its start and now): its middle slot's
 * start (`06:30`), as a day is hard to read from its ends alone. None for the shorter ranges.
 */
export const axisMiddle = (history: HostHistory, end: number): number | undefined =>
  history.range === '24h'
    ? graphStart(history, end) + (history.count / 2) * history.bucket
    : undefined

/**
 * Less than the range sampled (`since 13:40`): the oldest sample is past the first slot. Not
 * `since` past the axis' start alone: a full range's first sample sits inside its first bucket.
 */
export const isPartial = (history: HostHistory, end: number): boolean =>
  history.since >= graphStart(history, end) + history.bucket

/** The CPU graph's top, cores: a third over the cores (the dashed line), or the peak past that. */
export const graphScale = (history: HostHistory, cores: number): number =>
  Math.max(cores * 1.3, ...history.buckets.map(item => item.cores))

/** The slot of a bucket in `historySlots`, 0 the oldest. */
export const slotOf = (at: number, now: number, history: HostHistory): number =>
  history.count -
  1 -
  Math.round((Math.floor(now / history.bucket) * history.bucket - at) / history.bucket)

/** `13:10`, in the browser's zone. */
export const clockText = (at: number): string =>
  new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })

/** `13:10:30`, in the browser's zone. */
const secondsText = (at: number): string =>
  new Date(at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  })

/**
 * A spike's label: `13:10 models:check, 21 cores`; to the second when a bucket is under a minute
 * (`13:10:30`), as two buckets share the minute.
 */
export const spikeText = (spike: HostSpike, bucket: number): string =>
  `${bucket < minute ? secondsText(spike.at) : clockText(spike.at)} ${spike.command}, ${coresFigure(spike.cores)} ${spike.cores === 1 ? 'core' : 'cores'}`
