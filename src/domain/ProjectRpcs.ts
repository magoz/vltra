import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'
import { BranchDeletions, RetiredWorktree } from './Vltra.ts'

// A project page's writes (DESIGN.md "Launcher and worktrees" → Retire, Branches; the Projects
// tab's Delete project): retire a worktree, delete local branches, delete a project's sessions.
// Served at `/api/rpc` by `src/server/projects/project-rpc-handlers.server.ts` with the Effects the
// Next app's server actions run (`src/lib/data/vltra/launcher.ts`, `branch-cleanup.ts`,
// `actions.ts`), whose inputs these are.

const Id = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200))

/** An absolute path (the server checks it is a checkout). */
const Directory = Schema.String.check(
  Schema.isMaxLength(4096),
  Schema.makeFilter((value: string) => value.startsWith('/'), { message: 'Absolute path' })
)

export const RetireWorktreeInput = Schema.Struct({
  projectID: Id,
  directory: Directory,
  /**
   * Keep the worktree's branch even when GitHub has its commits: Clean up deletes the branches of
   * everything it retired in one go after, with one `git fetch`.
   */
  keepBranch: Schema.optional(Schema.Boolean)
})

export type RetireWorktreeInput = typeof RetireWorktreeInput.Type

/**
 * A local branch name as git allows it, enough to pass it to `git branch -D --` safely (the server
 * deletes only a branch it finds among the repository's own).
 */
export const BranchName = Schema.String.check(
  Schema.isMaxLength(255),
  Schema.makeFilter((value: string) => /^(?!-)[^\s\p{Cc}~^:?*[\\]+$/u.test(value), {
    message: 'A branch name'
  })
)

/** A full commit id (SHA-1 or SHA-256). */
export const CommitId = Schema.String.check(
  Schema.makeFilter((value: string) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value), {
    message: 'A commit id'
  })
)

/**
 * A branch to delete: one the list called on GitHub (the server checks again, after a fetch), or
 * one only on this machine, deleted only while its tip is still the one the confirmation showed.
 */
export const BranchToDelete = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('github'), name: BranchName }),
  Schema.Struct({ kind: Schema.Literal('local'), name: BranchName, tip: CommitId })
])

export type BranchToDelete = typeof BranchToDelete.Type

/** Local branches of the repository whose primary checkout is `repo`. */
export const DeleteBranchesInput = Schema.Struct({
  repo: Directory,
  branches: Schema.Array(BranchToDelete).check(Schema.isMinLength(1), Schema.isMaxLength(2000))
})

export type DeleteBranchesInput = typeof DeleteBranchesInput.Type

/** A project on Projects: its `projectKey` (a project id, or `other`). */
export const DeleteProjectInput = Schema.Struct({ project: Id })

export type DeleteProjectInput = typeof DeleteProjectInput.Type

/** The server did not make the change: `message` is what the user reads. */
export class ProjectRefused extends Schema.TaggedError<ProjectRefused>()('ProjectRefused', {
  message: Schema.String
}) {}

export const ProjectRpcs = RpcGroup.make(
  /** A worktree retired (never forced), then its branch when GitHub has it, its test databases. */
  Rpc.make('RetireWorktree', {
    payload: RetireWorktreeInput,
    success: RetiredWorktree,
    error: ProjectRefused
  }),
  /** Local branches deleted, each outcome in order (refusals are outcomes, not failures). */
  Rpc.make('DeleteBranches', {
    payload: DeleteBranchesInput,
    success: BranchDeletions,
    error: ProjectRefused
  }),
  /** Every session filed under the project removed in OpenCode, for good. */
  Rpc.make('DeleteProject', { payload: DeleteProjectInput, error: ProjectRefused })
)
