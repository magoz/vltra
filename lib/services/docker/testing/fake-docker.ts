import { Effect, Layer, Option, Ref } from 'effect'
import { Docker, DockerRemoveError, DockerUnavailableError } from '@/lib/services/docker/service'

/** A container the fake holds: its id, name and labels. */
export type FakeContainer = {
  readonly id: string
  readonly name: string
  readonly labels: Readonly<Record<string, string>>
}

export type FakeDocker = {
  readonly layer: Layer.Layer<Docker>
  /** The containers there from now on. */
  readonly setContainers: (containers: ReadonlyArray<FakeContainer>) => Effect.Effect<void>
  /** Every call fails with this from now on (none: Docker answers again). */
  readonly setUnavailable: (
    reason: DockerUnavailableError['reason'] | undefined
  ) => Effect.Effect<void>
  /** Every removal fails from now on, removing nothing (false: they succeed again). */
  readonly setRemoveFailure: (failing: boolean) => Effect.Effect<void>
  /** The containers still there. */
  readonly containers: Effect.Effect<ReadonlyArray<FakeContainer>>
  /** Each removal asked, in order (failed ones too). */
  readonly removals: Effect.Effect<ReadonlyArray<ReadonlyArray<string>>>
}

/** Docker in memory: lists by label, removes from its list. Touches nothing. */
export const makeFakeDocker = (initial: ReadonlyArray<FakeContainer> = []) =>
  Effect.gen(function* () {
    const containers = yield* Ref.make(initial)
    const removals = yield* Ref.make<ReadonlyArray<ReadonlyArray<string>>>([])
    const unavailable = yield* Ref.make(Option.none<DockerUnavailableError['reason']>())
    const removeFailure = yield* Ref.make(false)

    const reachable = Effect.flatMap(Ref.get(unavailable), reason =>
      Option.isSome(reason)
        ? Effect.fail(new DockerUnavailableError({ reason: reason.value, message: 'fake' }))
        : Effect.void
    )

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
          yield* Ref.update(removals, list => [...list, ids])
          yield* reachable

          if (yield* Ref.get(removeFailure)) {
            return yield* new DockerRemoveError({ message: 'Docker could not remove it' })
          }

          yield* Ref.update(containers, list => list.filter(item => !ids.includes(item.id)))
        })
    })

    const fake: FakeDocker = {
      layer,
      setContainers: list => Ref.set(containers, list),
      setUnavailable: reason => Ref.set(unavailable, Option.fromNullishOr(reason)),
      setRemoveFailure: failing => Ref.set(removeFailure, failing),
      containers: Ref.get(containers),
      removals: Ref.get(removals)
    }

    return fake
  })
