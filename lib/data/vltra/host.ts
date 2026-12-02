import { Effect, Option } from 'effect'
import { isWithin } from '@/lib/data/vltra/checkouts'
import { snapshotRows } from '@/lib/data/vltra/snapshot'
import { VltraStore } from '@/lib/data/vltra/store'
import type {
  HostConsumer,
  HostHeaviest,
  HostPlace,
  HostPressure,
  HostSession,
  HostSummary,
  RepoCheckout,
  VltraRow
} from '@/lib/data/vltra/types'
import { Host } from '@/lib/services/host/service'
import type { HostReading, Pressure, ProcessUsage } from '@/lib/services/host/service'
import { Repos } from '@/lib/services/repos/service'

// The host's load for the header (`GET /api/vltra/host`) and, on request, what loads it
// (`GET /api/vltra/host/heaviest`): processes grouped by program and folder, ranked, and placed
// in the launcher's checkouts with the session that lives there.

/** How many groups the heaviest list shows. */
export const heaviestCount = 5

const pressure = (reading: Pressure | undefined): HostPressure | undefined =>
  reading === undefined ? undefined : { some: reading.some.avg60, full: reading.full?.avg60 }

/** The service's reading as the wire summary: memory in use, swap only when there is some. */
export const hostSummary = (reading: HostReading): HostSummary => {
  const { memory, disk } = reading

  return {
    hostname: reading.hostname,
    cores: reading.cores,
    uptime: reading.uptime,
    load: reading.load,
    cpuPressure: pressure(reading.cpuPressure),
    memory:
      memory === undefined
        ? undefined
        : { used: memory.total - memory.available, total: memory.total },
    swap:
      memory === undefined || memory.swapTotal <= 0
        ? undefined
        : { used: memory.swapTotal - memory.swapFree, total: memory.swapTotal },
    memoryPressure: pressure(reading.memoryPressure),
    disk: disk === undefined ? undefined : { used: disk.used, total: disk.used + disk.available }
  }
}

/** One group before it is placed: a program in a folder (or OpenCode's / Vltra's own). */
export type ProcessGroup = {
  readonly name: string
  readonly cwd: string | undefined
  readonly role: ProcessUsage['role']
  readonly processes: number
  readonly cores: number
  readonly memory: number
}

/**
 * Processes summed by (name, folder): a dev server's workers count as one (`workerd ×2`). OpenCode's
 * server and this Vltra stay groups of their own.
 */
export const groupProcesses = (
  processes: ReadonlyArray<ProcessUsage>
): ReadonlyArray<ProcessGroup> =>
  Array.from(
    Map.groupBy(processes, item =>
      JSON.stringify([item.name, item.cwd ?? null, item.role ?? null])
    ),
    ([, members]): ProcessGroup => ({
      name: members[0]?.name ?? '',
      cwd: members[0]?.cwd,
      role: members[0]?.role,
      processes: members.length,
      cores: members.reduce((sum, item) => sum + item.cores, 0),
      memory: members.reduce((sum, item) => sum + item.memory, 0)
    })
  )

/**
 * How much of the machine a group takes: its larger share, CPU (cores of all) or memory (of RAM).
 * One scale for both, so a model checker on 19 of 32 cores and a dev server holding 20 of 62 GB
 * both rank high without two lists.
 */
export const machineShare = (
  group: Pick<ProcessGroup, 'cores' | 'memory'>,
  machine: { readonly cores: number; readonly memory: number }
): number =>
  Math.max(
    machine.cores > 0 ? group.cores / machine.cores : 0,
    machine.memory > 0 ? group.memory / machine.memory : 0
  )

/** The `count` groups taking most of the machine (`machineShare`), largest first. */
export const heaviestGroups = (
  groups: ReadonlyArray<ProcessGroup>,
  machine: { readonly cores: number; readonly memory: number },
  count = heaviestCount
): ReadonlyArray<ProcessGroup> =>
  groups
    .flatMap(group => {
      const share = machineShare(group, machine)

      return share > 0 ? [{ group, share }] : []
    })
    .toSorted((left, right) => right.share - left.share)
    .slice(0, count)
    .map(({ group }) => group)

/** The innermost checkout (a primary or a linked worktree) containing `directory`. */
const checkoutAt = (repos: ReadonlyArray<RepoCheckout>, directory: string) =>
  repos
    .flatMap(repo => [
      { repo: repo.name, directory: repo.directory, branch: repo.branch },
      ...repo.worktrees.map(worktree => ({
        repo: repo.name,
        directory: worktree.directory,
        branch: worktree.branch
      }))
    ])
    .filter(place => isWithin(directory, place.directory))
    .reduce<{ repo: string; directory: string; branch: string | undefined } | undefined>(
      (best, place) =>
        best === undefined || place.directory.length > best.directory.length ? place : best,
      undefined
    )

const busy = (row: VltraRow) => row.state === 'working' || row.state === 'blocked'

/**
 * The session living in a checkout (its folder or below, still there): one working or blocked
 * there, the latest such, since it is the likeliest cause of the load; else the latest of any.
 */
export const sessionIn = (
  rows: ReadonlyArray<VltraRow>,
  directory: string
): HostSession | undefined => {
  const here = rows.filter(row => !row.gone && isWithin(row.directory, directory))
  const pool = here.some(busy) ? here.filter(busy) : here

  const latest = pool.reduce<VltraRow | undefined>(
    (best, row) => (best === undefined || row.activeAt > best.activeAt ? row : best),
    undefined
  )

  return latest === undefined
    ? undefined
    : { id: latest.id, title: latest.title, state: latest.state }
}

/** Where a group runs: its role, else the checkout holding its folder, else the folder. */
export const placeOf = (
  group: Pick<ProcessGroup, 'cwd' | 'role'>,
  repos: ReadonlyArray<RepoCheckout>,
  rows: ReadonlyArray<VltraRow>
): HostPlace => {
  if (group.role !== undefined) return { kind: group.role }

  if (group.cwd === undefined) return { kind: 'unknown' }

  const checkout = checkoutAt(repos, group.cwd)

  if (checkout === undefined) return { kind: 'directory', directory: group.cwd }

  return {
    kind: 'checkout',
    repo: checkout.repo,
    directory: checkout.directory,
    branch: checkout.branch,
    session: sessionIn(rows, checkout.directory)
  }
}

/** The heaviest groups, placed. */
export const heaviest = (input: {
  readonly processes: ReadonlyArray<ProcessUsage>
  readonly machine: { readonly cores: number; readonly memory: number }
  readonly repos: ReadonlyArray<RepoCheckout>
  readonly rows: ReadonlyArray<VltraRow>
}): HostHeaviest => ({
  consumers: heaviestGroups(groupProcesses(input.processes), input.machine).map(
    (group): HostConsumer => ({
      name: group.name,
      processes: group.processes,
      cores: group.cores,
      memory: group.memory,
      place: placeOf(group, input.repos, input.rows)
    })
  )
})

/** `GET /api/vltra/host`: none off Linux. */
export const loadHostSummary = Effect.flatMap(Host, host =>
  Effect.map(host.reading, Option.map(hostSummary))
)

/**
 * `GET /api/vltra/host/heaviest`: walks the processes (`Host.processes`), then places the heaviest
 * in the launcher's checkouts (`Repos.list`, OpenCode's project folders included) with the
 * watcher's sessions. None when the machine cannot be read.
 */
export const loadHeaviest = Effect.gen(function* () {
  const host = yield* Host
  const repos = yield* Repos
  const view = yield* Effect.flatMap(VltraStore, store => store.view)
  // The global project's directory is `/`, never a repository.
  const projects = Array.from(view.model.projects.values()).filter(item => item.directory !== '/')

  // The walk and the checkouts' listing (a git run per repository) at once.
  const [reading, processes, checkouts] = yield* Effect.all(
    [host.reading, host.processes, repos.list(projects.map(project => project.directory))],
    { concurrency: 'unbounded' }
  )

  if (Option.isNone(reading) || Option.isNone(processes)) return Option.none<HostHeaviest>()

  return Option.some(
    heaviest({
      processes: processes.value,
      machine: { cores: reading.value.cores, memory: reading.value.memory?.total ?? 0 },
      repos: checkouts,
      rows: snapshotRows(view.snapshot)
    })
  )
}).pipe(Effect.withSpan('host.heaviest'))
