import { ProjectRefused, ProjectRpcs } from '#domain/ProjectRpcs'
import type { DeleteBranchesInput, RetireWorktreeInput } from '#domain/ProjectRpcs'
import type { BranchDeletions, RetiredWorktree } from '#domain/Vltra'
import { Context, Effect, Layer, Predicate } from 'effect'
import { RpcClient } from 'effect/rpc'
import { AppRpcClient } from '../../rpc/AppRpcClient.ts'

/**
 * A project page's writes (DESIGN.md "Launcher and worktrees" → Retire, Branches): retire a
 * worktree, delete local branches, delete a project's sessions. Every failure is a
 * `ProjectRefused` with the words the user reads.
 */
export class Projects extends Context.Service<
  Projects,
  {
    readonly retire: (input: RetireWorktreeInput) => Effect.Effect<RetiredWorktree, ProjectRefused>
    readonly deleteBranches: (
      input: DeleteBranchesInput
    ) => Effect.Effect<BranchDeletions, ProjectRefused>
    readonly deleteProject: (project: string) => Effect.Effect<void, ProjectRefused>
  }
>()('projects/Projects') {
  /** Over `ProjectRpcs` on the protocol the entry module provides (`AppRpcClient`). */
  static readonly layerRpc = Layer.effect(
    Projects,
    Effect.gen(function* () {
      const client = yield* RpcClient.make(ProjectRpcs)
      const { guard } = yield* AppRpcClient

      const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        guard(effect).pipe(
          Effect.mapError(error =>
            Predicate.isTagged(error, 'ProjectRefused')
              ? error
              : new ProjectRefused({ message: 'Vltra did not answer' })
          )
        )

      return Projects.of({
        retire: input => refusal(client.RetireWorktree(input)),
        deleteBranches: input => refusal(client.DeleteBranches(input)),
        deleteProject: project => refusal(client.DeleteProject({ project }))
      })
    })
  )
}
