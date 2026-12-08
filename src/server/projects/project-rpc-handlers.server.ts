import { Effect } from 'effect'
import { ProjectRefused, ProjectRpcs } from '@/domain/ProjectRpcs'
import { deleteProject } from '@/lib/data/vltra/actions'
import { deleteBranches } from '@/lib/data/vltra/branch-cleanup'
import { retireWorktree } from '@/lib/data/vltra/launcher'
import { rpcCall } from '@/server/rpc/rpc-call'

const refused = (message: string) => new ProjectRefused({ message })

/**
 * `ProjectRpcs` on the server: the Effects the Next app's `app/retire-worktree-action.ts`,
 * `delete-branches-action.ts` and `delete-project-action.ts` run, over OpenCode, the repositories,
 * worktree-manage and Docker.
 */
export const ProjectRpcHandlers = ProjectRpcs.toLayer({
  RetireWorktree: input => rpcCall('rpc.projects.retire-worktree', retireWorktree(input), refused),
  DeleteBranches: input => rpcCall('rpc.projects.delete-branches', deleteBranches(input), refused),
  DeleteProject: input =>
    rpcCall('rpc.projects.delete-project', Effect.asVoid(deleteProject(input)), refused)
})
