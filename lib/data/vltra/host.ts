import { Clock, Effect, Option } from 'effect'
import { hostHistory } from '@/lib/data/vltra/host-history'
import { HostSampler } from '@/lib/data/vltra/host-sampler'
import { hostUsage } from '@/lib/data/vltra/host-usage'
import { snapshotRows } from '@/lib/data/vltra/snapshot'
import { VltraStore } from '@/lib/data/vltra/store'
import type {
  HostMemoryWaits,
  HostPressure,
  HostRange,
  HostSummary,
  HostUsage
} from '@/lib/data/vltra/types'
import { Host } from '@/lib/services/host/service'
import type { CgroupReading, HostReading, Pressure } from '@/lib/services/host/service'

// The host's load for the header (`GET /api/vltra/host`) and who uses it (`GET /api/vltra/host/usage`,
// the sampler's latest sample by session, with the panel graph's range).

const pressure = (reading: Pressure | undefined): HostPressure | undefined =>
  reading === undefined ? undefined : { some: reading.some.avg60, full: reading.full?.avg60 }

/**
 * OpenCode's and Vltra's memory stall (`some` avg60) from their cgroups; none when neither is
 * known (no cgroup v2), so the view judges by the machine's instead.
 */
const ownWaits = (cgroups: CgroupReading | undefined): HostMemoryWaits | undefined => {
  const opencode = cgroups?.opencode?.memory.some.avg60
  const vltra = cgroups?.vltra?.memory.some.avg60

  return opencode === undefined && vltra === undefined ? undefined : { opencode, vltra }
}

/**
 * The service's reading as the wire summary: memory in use, swap only when there is some, and
 * OpenCode's and Vltra's own memory stall (`memoryWaits`).
 */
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
    memoryWaits: ownWaits(reading.cgroups),
    disk: disk === undefined ? undefined : { used: disk.used, total: disk.used + disk.available }
  }
}

/** `GET /api/vltra/host`: none off Linux. */
export const loadHostSummary = Effect.gen(function* () {
  const host = yield* Host
  const reading = yield* host.reading

  return Option.map(reading, hostSummary)
}).pipe(Effect.withSpan('host.summary'))

/**
 * `GET /api/vltra/host/usage?range=`: the sampler's latest sample by who, placed in the launcher's
 * checkouts (`HostSampler.checkouts`) with the watcher's sessions, and the graph's `range` by
 * bucket. None until the sampler has a sample.
 */
export const loadHostUsage = (range: HostRange) =>
  Effect.gen(function* () {
    const sampler = yield* HostSampler
    const latest = yield* sampler.latest

    if (Option.isNone(latest)) return Option.none<HostUsage>()

    const [repos, view, points] = yield* Effect.all(
      [sampler.checkouts, Effect.flatMap(VltraStore, store => store.view), sampler.history],
      { concurrency: 'unbounded' }
    )

    const sample = latest.value
    const memory = sample.reading.memory

    const usage: HostUsage = {
      ...hostUsage({
        sample,
        repos,
        rows: snapshotRows(view.snapshot),
        machine: { cores: sample.reading.cores, memory: memory?.total ?? 0 }
      }),
      history: hostHistory(points, yield* Clock.currentTimeMillis, sample.reading.cores, range)
    }

    return Option.some(usage)
  }).pipe(Effect.withSpan('host.usage', { attributes: { range } }))
