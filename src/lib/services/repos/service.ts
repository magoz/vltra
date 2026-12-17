import { Context, Schema } from 'effect'
import type { Effect, Option } from 'effect'
import type { LeftoverBranch, PullRequest, RepoCheckout, WorktreeOwner } from '@/domain/Vltra'

/** One checkout as git sees it (`Repos.inspect`). Paths are canonical (real). */
export type CheckoutInfo = {
  /** The checkout's top level. */
  readonly directory: string
  /** Its repository's primary checkout (itself when it is the primary). */
  readonly primary: string
  /** A linked worktree (`.git` is a file), not the primary checkout. */
  readonly linked: boolean
  /** Checked-out branch; undefined when detached. */
  readonly branch: string | undefined
  /** `dotfiles` only for a linked worktree with the plugin's marker for its current branch. */
  readonly owner: WorktreeOwner
}

/** A repository's local branches, for the branch clean-up (`Repos.branches`). */
export type RepoBranches = {
  /** origin's default branch (`origin/HEAD`), else a local `main` or `master`. */
  readonly defaultBranch: string | undefined
  /** Local branches checked out somewhere (the primary checkout included): where. */
  readonly checkedOut: ReadonlyMap<string, string>
  /** Every other local branch but the default one, classified, newest commit first. */
  readonly leftovers: ReadonlyArray<LeftoverBranch>
}

/** HEAD is per checkout, including when detached. Switches are newest first, at second precision. */
export type BranchHistory = {
  readonly original?: string
  readonly switches: ReadonlyArray<{
    readonly at: number
    readonly from: string
    readonly to: string
  }>
}

/**
 * `git fetch --prune origin` failed or timed out: origin's refs may be stale, so nothing may be
 * called safe on GitHub from them. `message` is user-safe.
 */
export class GitFetchError extends Schema.TaggedError<GitFetchError>()('GitFetchError', {
  directory: Schema.String,
  message: Schema.String
}) {}

/** `git branch -D` refused or failed; `message` is git's sanitized last line. */
export class BranchDeleteError extends Schema.TaggedError<BranchDeleteError>()(
  'BranchDeleteError',
  { directory: Schema.String, branch: Schema.String, message: Schema.String }
) {}

export type ReposOperations = {
  /**
   * The git repositories under the launcher roots (each root is a repository, or a folder whose
   * child repositories count), plus `extra` repository directories (OpenCode's projects), each
   * with its linked worktrees and their owners. Linked worktrees are never listed on their own;
   * they belong to their primary. Missing roots and broken repositories are skipped.
   */
  readonly list: (extra: Iterable<string>) => Effect.Effect<ReadonlyArray<RepoCheckout>>
  /** Re-read one primary's linked checkouts before cleaning up its branches. */
  readonly checkout: (primary: string) => Effect.Effect<Option.Option<RepoCheckout>>
  /** The worktree marker and HEAD reflog. None if Git could not supply a history. */
  readonly branchHistory: (directory: string) => Effect.Effect<Option.Option<BranchHistory>>
  /**
   * The launcher roots that are plain folders: a directory that is not a repository and has no
   * repository (or linked worktree) among its children, so `list` finds nothing in it. Canonical
   * paths; missing roots are skipped.
   */
  readonly folders: Effect.Effect<ReadonlyArray<string>>
  /** The checkout whose top level is `directory`; none when it is not one (or is gone). */
  readonly inspect: (directory: string) => Effect.Effect<Option.Option<CheckoutInfo>>
  /**
   * The branch's pull request (`gh pr list --head <branch>` in the repository), cached for a few
   * minutes. Waits briefly for a lookup that is not cached yet and answers `unknown` meanwhile (it
   * keeps running and lands in the cache); failures are `unknown`, no PR is `none`.
   */
  readonly pullRequest: (input: {
    readonly repo: string
    readonly branch: string
  }) => Effect.Effect<PullRequest>
  /**
   * The local branches of the repository whose primary checkout is `primary` (one `git
   * for-each-ref`), with the leftovers classified: on GitHub (in an origin branch, or a PR head
   * for it or its ancestor) or only here, with their unique commit counts. Git's answers are kept
   * per refs state, so an unchanged repository costs one git run; GitHub's PR heads (one `gh pr
   * list` per repository) are cached like `pullRequest` (`unknown` while the first loads), or with
   * `fresh` read now and waited for (deleting). `names` limits the leftovers classified. None
   * without an `origin` remote (no remote-tracking refs) or when git fails.
   */
  readonly branches: (input: {
    readonly primary: string
    readonly fresh: boolean
    readonly names?: ReadonlyArray<string>
  }) => Effect.Effect<Option.Option<RepoBranches>>
  /** `git fetch --prune origin` in `primary`, non-interactive and bounded. */
  readonly fetchOrigin: (primary: string) => Effect.Effect<void, GitFetchError>
  /** `git branch -D <name>` in `primary` (the caller checks it is safe). Never a remote branch. */
  readonly deleteBranch: (input: {
    readonly primary: string
    readonly name: string
  }) => Effect.Effect<void, BranchDeleteError>
}

/** Git repositories and worktrees on the host, for the launcher. Vltra runs next to them. */
export class Repos extends Context.Service<Repos, ReposOperations>()('@vltra/Repos') {}
