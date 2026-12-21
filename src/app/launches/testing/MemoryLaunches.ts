import { fallbackBranch } from '#domain/Branch'
import { LaunchRefused } from '#domain/LaunchRpcs'
import type { LaunchInput } from '#domain/LaunchRpcs'
import type { BranchSuggestion } from '#domain/Vltra'
import { Effect, Layer, Option, Ref } from 'effect'
import { Launches } from '../services/Launches.ts'

/**
 * `Launches` in memory: records each dismissal, launch (`launch_1`, `launch_2`…), new session
 * (`ses_new_1`…) and suggestion asked; suggests `model` when set, else the fallback slug; while
 * `refusing` is set, refuses with it.
 */
export const makeMemoryLaunches = Effect.gen(function* () {
  const dismissed = yield* Ref.make<ReadonlyArray<string>>([])
  const launched = yield* Ref.make<ReadonlyArray<LaunchInput>>([])
  const created = yield* Ref.make<ReadonlyArray<string>>([])
  const suggested = yield* Ref.make<ReadonlyArray<string>>([])
  const beforeSuggestion = yield* Ref.make<Effect.Effect<void, LaunchRefused>>(Effect.void)
  const model = yield* Ref.make(Option.none<string>())
  const refusing = yield* Ref.make(Option.none<string>())

  const refused = Effect.flatMap(Ref.get(refusing), refusal =>
    Option.isSome(refusal)
      ? Effect.fail(new LaunchRefused({ message: refusal.value }))
      : Effect.void
  )

  const layer = Layer.succeed(
    Launches,
    Launches.of({
      dismiss: id =>
        Effect.andThen(
          refused,
          Ref.update(dismissed, all => [...all, id])
        ),
      launch: input =>
        Effect.andThen(
          refused,
          Ref.modify(launched, all => [`launch_${all.length + 1}`, [...all, input]])
        ),
      newSession: directory =>
        Effect.andThen(
          refused,
          Ref.modify(created, all => [`ses_new_${all.length + 1}`, [...all, directory]])
        ),
      suggestBranch: task =>
        Effect.gen(function* () {
          yield* Ref.update(suggested, all => [...all, task])
          yield* Effect.flatten(Ref.get(beforeSuggestion))

          const branch = yield* Ref.get(model)

          const suggestion: BranchSuggestion = Option.isSome(branch)
            ? { branch: branch.value, source: 'model' }
            : { branch: fallbackBranch(task), source: 'fallback' }

          return suggestion
        })
    })
  )

  return { layer, dismissed, launched, created, suggested, beforeSuggestion, model, refusing }
})
