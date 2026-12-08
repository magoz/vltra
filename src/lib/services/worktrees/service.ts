import { Context, Schema } from 'effect'
import type { Effect } from 'effect'

/** A linked worktree without the dotfiles marker (Pi/Herdr-made, or a plain `git worktree add`). */
export type UnmarkedCheckout = {
  /** Its repository's primary checkout (`worktree-manage --cwd`). Canonical. */
  readonly primary: string
  /** The worktree's top level. Canonical. */
  readonly directory: string
}

/** What `worktree-manage retire-checkout` reports: the leases it released; the branch is kept. */
export type RetiredCheckout = {
  readonly released: ReadonlyArray<string>
  readonly branch: string
}

/**
 * `worktree-manage` refused (nothing changed: dirty checkout, a Herdr pane there, Herdr down, …) or
 * stopped part way (its receipt says what happened). `message` is user-safe: worktree-manage's own
 * sanitized reason, never raw output.
 */
export class WorktreeRetireError extends Schema.TaggedError<WorktreeRetireError>()(
  'WorktreeRetireError',
  { directory: Schema.String, message: Schema.String }
) {}

export type WorktreesOperations = {
  /**
   * Retires an unmarked worktree through the dotfiles `worktree-manage` (`plan-checkout
   * --unmarked`, then `retire-checkout --unmarked` with the plan's token): database leases released,
   * `git worktree remove` without force, branch kept, refused while Herdr still uses it. It does
   * not know about OpenCode sessions: the caller must not retire a worktree with busy ones.
   */
  readonly retireUnmarked: (
    checkout: UnmarkedCheckout
  ) => Effect.Effect<RetiredCheckout, WorktreeRetireError>
}

/**
 * Worktree retirement Vltra runs itself, for the worktrees OpenCode's dotfiles plugin does not own
 * (it refuses unmarked ones). Marked worktrees go through OpenCode `worktree.remove`.
 */
export class Worktrees extends Context.Service<Worktrees, WorktreesOperations>()(
  '@vltra/Worktrees'
) {}
