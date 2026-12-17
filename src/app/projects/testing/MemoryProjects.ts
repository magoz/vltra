import { ProjectRefused } from '#domain/ProjectRpcs'
import type { DeleteBranchesInput, RetireWorktreeInput } from '#domain/ProjectRpcs'
import type { BranchDeletions, RetiredWorktree } from '#domain/Vltra'
import { Effect, Layer, Ref } from 'effect'
import { Projects } from '../services/Projects.ts'

/** One write `Projects` was asked for, in order. */
export type ProjectCall =
  | { readonly action: 'retire'; readonly input: RetireWorktreeInput }
  | { readonly action: 'deleteBranches'; readonly input: DeleteBranchesInput }
  | { readonly action: 'deleteProject'; readonly project: string }

/**
 * `Projects` in memory: records every call; a retirement answers `retired(input)` (nothing to
 * say by default) unless `refusals` holds a message for its directory; branch deletions answer
 * `deleted(input)` (every branch deleted by default) unless refused for the repo; while
 * `refusing` is set, every call fails.
 */
export const makeMemoryProjects = Effect.gen(function* () {
  const calls = yield* Ref.make<ReadonlyArray<ProjectCall>>([])
  const refusals = yield* Ref.make<ReadonlyMap<string, string>>(new Map())
  const refusing = yield* Ref.make<string | undefined>(undefined)

  const retired = yield* Ref.make<(input: RetireWorktreeInput) => RetiredWorktree>(() => ({}))

  const deleted = yield* Ref.make<(input: DeleteBranchesInput) => BranchDeletions>(input => ({
    branches: input.branches.map(branch => ({ name: branch.name, outcome: 'deleted' as const }))
  }))

  const record = (call: ProjectCall, refusal: string | undefined) =>
    Effect.gen(function* () {
      yield* Ref.update(calls, all => [...all, call])

      const message = refusal ?? (yield* Ref.get(refusing))

      if (message !== undefined) return yield* new ProjectRefused({ message })
    })

  const layer = Layer.succeed(
    Projects,
    Projects.of({
      retire: input =>
        Effect.gen(function* () {
          const refusal = (yield* Ref.get(refusals)).get(input.directory)

          yield* record({ action: 'retire', input }, refusal)

          return (yield* Ref.get(retired))(input)
        }),
      deleteBranches: input =>
        Effect.gen(function* () {
          const refusal = (yield* Ref.get(refusals)).get(input.repo)
          yield* record({ action: 'deleteBranches', input }, refusal)

          return (yield* Ref.get(deleted))(input)
        }),
      deleteProject: project => record({ action: 'deleteProject', project }, undefined)
    })
  )

  return { layer, calls, refusals, refusing, retired, deleted }
})
