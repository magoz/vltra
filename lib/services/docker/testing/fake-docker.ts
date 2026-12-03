import { Effect, Layer, Option, Ref } from 'effect'
import { Docker, DockerRemoveError, DockerUnavailableError } from '@/lib/services/docker/service'

/** A container the fake holds: its id, name and labels. */
export type FakeContainer = {
  readonly id: string
  readonly name: string
  readonly labels: Readonly<Record<string, string>>
}

/** A named volume the fake holds: its name and labels. */
export type FakeVolume = {
  readonly name: string
  readonly labels: Readonly<Record<string, string>>
}

export type FakeDocker = {
  readonly layer: Layer.Layer<Docker>
  /** The containers there from now on. */
  readonly setContainers: (containers: ReadonlyArray<FakeContainer>) => Effect.Effect<void>
  /** The named volumes there from now on. */
  readonly setVolumes: (volumes: ReadonlyArray<FakeVolume>) => Effect.Effect<void>
  /** Every call fails with this from now on (none: Docker answers again). */
  readonly setUnavailable: (
    reason: DockerUnavailableError['reason'] | undefined
  ) => Effect.Effect<void>
  /** Every removal fails from now on, removing nothing (false: they succeed again). */
  readonly setRemoveFailure: (failing: boolean) => Effect.Effect<void>
  /** Only volume removals fail from now on (a volume still in use; false: they succeed again). */
  readonly setVolumeRemoveFailure: (failing: boolean) => Effect.Effect<void>
  /** The containers still there. */
  readonly containers: Effect.Effect<ReadonlyArray<FakeContainer>>
  /** The named volumes still there. */
  readonly volumes: Effect.Effect<ReadonlyArray<FakeVolume>>
  /** Each removal asked, in order (failed ones too): container ids, or `volume <name>`s. */
  readonly removals: Effect.Effect<ReadonlyArray<ReadonlyArray<string>>>
}

/** Docker in memory: lists by label, removes from its lists. Touches nothing. */
export const makeFakeDocker = (initial: ReadonlyArray<FakeContainer> = []) =>
  Effect.gen(function* () {
    const containers = yield* Ref.make(initial)
    const volumes = yield* Ref.make<ReadonlyArray<FakeVolume>>([])
    const removals = yield* Ref.make<ReadonlyArray<ReadonlyArray<string>>>([])
    const unavailable = yield* Ref.make(Option.none<DockerUnavailableError['reason']>())
    const removeFailure = yield* Ref.make(false)
    const volumeRemoveFailure = yield* Ref.make(false)

    const reachable = Effect.flatMap(Ref.get(unavailable), reason =>
      Option.isSome(reason)
        ? Effect.fail(new DockerUnavailableError({ reason: reason.value, message: 'fake' }))
        : Effect.void
    )

    /** Records the removal; fails when Docker is unreachable or such removals fail. */
    const removal = (asked: ReadonlyArray<string>, failing: Ref.Ref<boolean>) =>
      Effect.gen(function* () {
        yield* Ref.update(removals, list => [...list, asked])
        yield* reachable

        if ((yield* Ref.get(removeFailure)) || (yield* Ref.get(failing))) {
          return yield* new DockerRemoveError({ message: 'Docker could not remove it' })
        }
      })

    const layer = Layer.succeed(Docker, {
      labelled: label =>
        Effect.gen(function* () {
          yield* reachable

          return (yield* Ref.get(containers)).flatMap(container => {
            const value = container.labels[label]

            return value === undefined ? [] : [{ id: container.id, name: container.name, value }]
          })
        }),
      remove: ids =>
        Effect.gen(function* () {
          yield* removal(ids, removeFailure)
          yield* Ref.update(containers, list => list.filter(item => !ids.includes(item.id)))
        }),
      labelledVolumes: label =>
        Effect.gen(function* () {
          yield* reachable

          return (yield* Ref.get(volumes)).flatMap(volume => {
            const value = volume.labels[label]

            return value === undefined ? [] : [{ name: volume.name, value }]
          })
        }),
      removeVolumes: names =>
        Effect.gen(function* () {
          yield* removal(
            names.map(name => `volume ${name}`),
            volumeRemoveFailure
          )
          yield* Ref.update(volumes, list => list.filter(item => !names.includes(item.name)))
        })
    })

    const fake: FakeDocker = {
      layer,
      setContainers: list => Ref.set(containers, list),
      setVolumes: list => Ref.set(volumes, list),
      setUnavailable: reason => Ref.set(unavailable, Option.fromNullishOr(reason)),
      setRemoveFailure: failing => Ref.set(removeFailure, failing),
      setVolumeRemoveFailure: failing => Ref.set(volumeRemoveFailure, failing),
      containers: Ref.get(containers),
      volumes: Ref.get(volumes),
      removals: Ref.get(removals)
    }

    return fake
  })
