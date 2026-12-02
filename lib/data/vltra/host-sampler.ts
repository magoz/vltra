import { Clock, Context, Duration, Effect, Layer, Option, Ref, Schedule } from 'effect'
import {
  recentSeries,
  remember,
  rollMinutes,
  rounded,
  topCommands
} from '@/lib/data/vltra/host-history'
import type { HistoryPoint, HistorySeries } from '@/lib/data/vltra/host-history'
import { dockerId, sampledLabels, scopeLabel } from '@/lib/data/vltra/host-usage'
import type { HostSampleInput, ScopeSample } from '@/lib/data/vltra/host-usage'
import { VltraStore } from '@/lib/data/vltra/store'
import type { RepoCheckout } from '@/lib/data/vltra/types'
import { Docker } from '@/lib/services/docker/service'
import { HostHistoryFile } from '@/lib/services/host-history/service'
import { Host } from '@/lib/services/host/service'
import type { HostReading, ScopeReading, ScopesReading } from '@/lib/services/host/service'
import { Repos } from '@/lib/services/repos/service'

// The host sampler (DESIGN.md "Host"): every 10 s it reads each leaf cgroup's counters
// (`Host.scopes`) and the machine (`Host.reading`), turns CPU time into cores since the previous
// sample, labels Docker containers, and keeps the latest sample, the last hour (compact) and the
// last day (a point per minute, each rolled up once it ends). The panel reads it instantly: no walk
// on request. Forked in the runtime from boot. Both are saved (`HostHistoryFile`) at most once a
// minute, on the shutdown signal and when the runtime stops, and loaded at boot, so a restart
// keeps them.

/** The latest sample, with the machine's reading taken with it. */
export type HostSample = HostSampleInput & { readonly reading: HostReading }

export type HostSamplerOperations = {
  /** None until two samples exist (cores are a difference), or without cgroup v2. */
  readonly latest: Effect.Effect<Option.Option<HostSample>>
  /** The last hour's samples and the last day's minutes, oldest first. */
  readonly history: Effect.Effect<HistorySeries>
  /**
   * Saves the history now when it has a point not saved yet (failures logged). Synchronous with the
   * live file, so the signal handler runs it before Next can exit (`flushVltra`).
   */
  readonly save: Effect.Effect<void>
  /**
   * The launcher's checkouts (`Repos.list` with OpenCode's project folders), to place commands:
   * the last list at once, refreshed in the background once a minute old.
   */
  readonly checkouts: Effect.Effect<ReadonlyArray<RepoCheckout>>
}

export class HostSampler extends Context.Service<HostSampler, HostSamplerOperations>()(
  '@vltra/HostSampler'
) {}

/** A process's start is known to the 100th of a second, the sample's time to the ms. */
const startSlack = 1000

/** How often the sampler reads. */
export const sampleEvery = Duration.seconds(10)

/** The first pair of samples this far apart, so the panel has cores a second after boot. */
const firstGap = Duration.seconds(1)

/** Docker is asked again for labels at most this often, and only for a container not seen yet. */
const labelsEvery = 60_000

/** The checkouts' list is refreshed when older than this. */
const checkoutsEvery = 60_000

/** The history is saved at most this often (only when it has a new point). */
export const saveEvery = Duration.minutes(1)

/**
 * Cores each cgroup used between two readings (CPU µs per wall µs). A cgroup new since `before`
 * started within the interval, so all its CPU time is the interval's; one whose counter went back
 * (a new cgroup at the same path) counts from zero. No earlier reading: none known yet, 0.
 */
export const scopeCores = (
  before: ScopesReading | undefined,
  after: ScopesReading
): ReadonlyMap<string, number> => {
  const seconds = before === undefined ? 0 : (after.at - before.at) / 1000
  const earlier = new Map(before?.scopes.map(scope => [scope.path, scope.usage]))

  return new Map(
    after.scopes.map(scope => {
      if (seconds <= 0) return [scope.path, 0]

      const previous = earlier.get(scope.path)

      const used =
        previous !== undefined && previous <= scope.usage ? scope.usage - previous : scope.usage

      // A cgroup seen for the first time that started before the last sample (out of the walk's
      // bounds then) has spent more than this interval: unknown, 0.
      const fresh =
        previous !== undefined ||
        scope.started === undefined ||
        before === undefined ||
        scope.started >= before.at - startSlack

      return [scope.path, fresh ? used / 1e6 / seconds : 0]
    })
  )
}

/** The whole machine's cores in use between two readings (the root cgroup's CPU); else the sum. */
export const machineCores = (
  before: ScopesReading | undefined,
  after: ScopesReading,
  scopes: ReadonlyMap<string, number>
): number => {
  const seconds = before === undefined ? 0 : (after.at - before.at) / 1000

  if (
    before?.usage !== undefined &&
    after.usage !== undefined &&
    seconds > 0 &&
    after.usage >= before.usage
  ) {
    return (after.usage - before.usage) / 1e6 / seconds
  }

  return Array.from(scopes.values()).reduce((sum, cores) => sum + cores, 0)
}

/** The commands using the most CPU in a sample, alike ones summed, at most `topCommands`. */
export const topOf = (
  scopes: ReadonlyArray<ScopeSample>
): ReadonlyArray<{ readonly command: string; readonly cores: number }> => {
  const byLabel = new Map<string, number>()

  for (const scope of scopes) {
    const label = scopeLabel(scope)

    byLabel.set(label, (byLabel.get(label) ?? 0) + scope.cores)
  }

  return Array.from(byLabel, ([command, cores]) => ({ command, cores }))
    .filter(item => item.cores > 0)
    .toSorted((left, right) => right.cores - left.cores)
    .slice(0, topCommands)
}

/** A sample as one compact point of the last hour (cores to two decimals: a small file). */
export const historyPoint = (sample: HostSample): HistoryPoint => {
  const memory = sample.reading.memory

  const stalls = [sample.reading.cgroups?.opencode, sample.reading.cgroups?.vltra].map(
    group => group?.memory.some.avg10 ?? 0
  )

  return {
    at: sample.at,
    cores: rounded(sample.cores),
    load: sample.reading.load.one,
    memory:
      memory === undefined
        ? 0
        : memory.total - memory.available + (memory.swapTotal - memory.swapFree),
    memoryTotal: memory === undefined ? 0 : memory.total + memory.swapTotal,
    stall: Math.max(...stalls),
    top: topOf(sample.scopes).map(item => ({ command: item.command, cores: rounded(item.cores) }))
  }
}

type Labels = {
  readonly at: number | undefined
  readonly byId: ReadonlyMap<string, Record<string, string>>
}

type Checkouts = { readonly at: number; readonly list: ReadonlyArray<RepoCheckout> }

export const makeHostSampler = Effect.gen(function* () {
  const host = yield* Host
  const docker = yield* Docker
  const repos = yield* Repos
  const store = yield* VltraStore
  const historyFile = yield* HostHistoryFile
  const scope = yield* Effect.scope

  const previous = yield* Ref.make<ScopesReading | undefined>(undefined)
  const latest = yield* Ref.make(Option.none<HostSample>())

  // The history saved before a restart: the minutes Vltra was down simply stay empty. The saved
  // hour's last minutes are rolled up with the next sample's.
  const history = yield* Ref.make(
    recentSeries(yield* historyFile.load, yield* Clock.currentTimeMillis)
  )

  /** The latest point's time when last saved (or loaded): nothing new, nothing written. */
  const savedAt = yield* Ref.make((yield* Ref.get(history)).points.at(-1)?.at)
  const labels = yield* Ref.make<Labels>({ at: undefined, byId: new Map() })
  const checkouts = yield* Ref.make<Checkouts | undefined>(undefined)
  const refreshing = yield* Ref.make(false)

  /**
   * The labels of the containers among `paths`: asked of Docker when one is not known yet (at most
   * once a minute); Docker unreachable leaves them unlabelled.
   */
  const labelsOf = (paths: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const ids = paths.flatMap(path => {
        const id = dockerId(path)

        return id === undefined ? [] : [id]
      })

      const known = yield* Ref.get(labels)
      const now = yield* Clock.currentTimeMillis
      const unknown = ids.some(id => !known.byId.has(id))

      if (!unknown || (known.at !== undefined && now - known.at < labelsEvery)) return known.byId

      const listed = yield* Effect.forEach(sampledLabels, label =>
        Effect.map(docker.labelled(label), containers =>
          containers.map(container => ({ ...container, label }))
        )
      ).pipe(
        Effect.map(lists => lists.flat()),
        Effect.catchTag('DockerUnavailableError', () => Effect.succeed(undefined))
      )

      if (listed === undefined) {
        yield* Ref.set(labels, { at: now, byId: known.byId })

        return known.byId
      }

      const byId = new Map<string, Record<string, string>>(ids.map(id => [id, {}]))

      for (const container of listed) {
        byId.set(container.id, { ...byId.get(container.id), [container.label]: container.value })
      }

      yield* Ref.set(labels, { at: now, byId })

      return byId
    })

  const sample = Effect.gen(function* () {
    const reading = yield* host.reading
    const started = yield* Clock.currentTimeNanos
    const scopes = yield* host.scopes
    // The cgroups' walk alone (synchronous): what the sampler costs every 10 s.
    const cost = Number((yield* Clock.currentTimeNanos) - started) / 1e6

    if (Option.isNone(scopes) || Option.isNone(reading)) return

    const before = yield* Ref.get(previous)

    yield* Ref.set(previous, scopes.value)

    if (before === undefined) return

    const cores = scopeCores(before, scopes.value)
    const byId = yield* labelsOf(scopes.value.scopes.map(item => item.path))

    const sampled: ReadonlyArray<ScopeSample> = scopes.value.scopes.map(
      (item: ScopeReading): ScopeSample => {
        const id = dockerId(item.path)

        return {
          ...item,
          cores: cores.get(item.path) ?? 0,
          labels: (id === undefined ? undefined : byId.get(id)) ?? {}
        }
      }
    )

    const next: HostSample = {
      at: scopes.value.at,
      cores: machineCores(before, scopes.value, cores),
      scopes: sampled,
      cost,
      reading: reading.value
    }

    yield* Ref.set(latest, Option.some(next))
    yield* Ref.update(history, ({ points, minutes }) => {
      const kept = remember(points, historyPoint(next))

      return { points: kept, minutes: rollMinutes(minutes, kept, next.at, reading.value.cores) }
    })
  }).pipe(Effect.withSpan('host.sample'))

  const listCheckouts = Effect.gen(function* () {
    const view = yield* store.view
    // The global project's directory is `/`, never a repository.
    const projects = Array.from(view.model.projects.values()).filter(item => item.directory !== '/')
    const list = yield* repos.list(projects.map(project => project.directory))

    yield* Ref.set(checkouts, { at: yield* Clock.currentTimeMillis, list })

    return list
  })

  const currentCheckouts = Effect.gen(function* () {
    const cached = yield* Ref.get(checkouts)

    if (cached === undefined) return yield* listCheckouts

    const now = yield* Clock.currentTimeMillis

    if (now - cached.at >= checkoutsEvery && !(yield* Ref.getAndSet(refreshing, true))) {
      yield* Effect.forkIn(listCheckouts.pipe(Effect.ensuring(Ref.set(refreshing, false))), scope)
    }

    return cached.list
  })

  const save = Effect.gen(function* () {
    const series = yield* Ref.get(history)
    const at = series.points.at(-1)?.at

    if (at === undefined || at === (yield* Ref.get(savedAt))) return

    yield* historyFile.save(series)
    yield* Ref.set(savedAt, at)
  }).pipe(
    Effect.catchTag('HostHistoryStoreError', error =>
      Effect.logWarning('Host history not saved', error.message)
    ),
    Effect.withSpan('host.history.save')
  )

  // Added before the fibers below, so it runs after they stop (a scope's finalizers run last
  // first) and has every point. Usually `flushVltra` saved at the signal already: nothing new.
  yield* Effect.addFinalizer(() => save)

  yield* Effect.forkScoped(Effect.sleep(saveEvery).pipe(Effect.andThen(save), Effect.forever))

  yield* Effect.forkScoped(
    Effect.gen(function* () {
      yield* sample
      yield* Effect.sleep(firstGap)
      yield* sample.pipe(Effect.repeat(Schedule.spaced(sampleEvery)))
    }).pipe(Effect.tapCause(cause => Effect.logError('Host sampler stopped', cause)))
  )

  return HostSampler.of({
    latest: Ref.get(latest),
    history: Ref.get(history),
    save,
    checkouts: currentCheckouts
  })
})

/** Forks the sampler for the lifetime of the runtime. */
export const HostSamplerLive = Layer.effect(HostSampler, makeHostSampler)
