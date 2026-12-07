import { Effect, Layer, Option, Ref } from 'effect'
import { Worktrees, WorktreeRetireError } from '@/lib/services/worktrees/service'
import type { UnmarkedCheckout } from '@/lib/services/worktrees/service'

export type FakeWorktrees = {
  readonly layer: Layer.Layer<Worktrees>
  /** Every retirement is refused with this message from now on (none: they succeed again). */
  readonly setRefusal: (message: string | undefined) => Effect.Effect<void>
  /** The checkouts asked to retire, in order (refused ones too). */
  readonly retired: Effect.Effect<ReadonlyArray<UnmarkedCheckout>>
}

/** Records retirements and succeeds (no leases, branch kept) unless a refusal is set. Touches nothing. */
export const makeFakeWorktrees = () =>
  Effect.gen(function* () {
    const retired = yield* Ref.make<ReadonlyArray<UnmarkedCheckout>>([])
    const refusal = yield* Ref.make(Option.none<string>())

    const layer = Layer.succeed(Worktrees, {
      retireUnmarked: checkout =>
        Effect.gen(function* () {
          yield* Ref.update(retired, list => [...list, checkout])

          const refused = yield* Ref.get(refusal)

          if (Option.isSome(refused)) {
            return yield* new WorktreeRetireError({
              directory: checkout.directory,
              message: refused.value
            })
          }

          return { released: [], branch: 'kept' }
        })
    })

    const fake: FakeWorktrees = {
      layer,
      setRefusal: message => Ref.set(refusal, Option.fromNullishOr(message)),
      retired: Ref.get(retired)
    }

    return fake
  })
