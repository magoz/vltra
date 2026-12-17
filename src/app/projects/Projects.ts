import { cleanupReport, localDeletionReport, retiredText } from '#domain/ProjectActions'
import type { RetireOutcome } from '#domain/ProjectActions'
import type { BranchOutcome } from '#domain/Vltra'
import { plural } from '#domain/VltraFormat'
import { Effect, Schema } from 'effect'
import { Command } from 'effect/ui'
import { Launches } from '../launches/services/Launches.ts'
import { ShellMessage } from '../shell/ShellModel.ts'
import { Projects } from './services/Projects.ts'

// A project page's Commands (DESIGN.md "Launcher and worktrees" → Retire, Branches): each write
// runs to its end and answers the one toast it says (`FinishedProjectWrite`), as the Next app's
// `retire-worktree.tsx`, `project-cleanup.tsx`, `local-branches.tsx` and `delete-project.tsx`.

/** `+ New session` in a project's primary checkout: opened in Agents, as the launcher's. */
export class StartProjectSession extends Command.Service<StartProjectSession>()(
  'projects/StartProjectSession',
  { args: { directory: Schema.String, place: Schema.String }, success: ShellMessage }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const launches = yield* Launches

      return ({ directory, place }) =>
        launches.newSession(directory).pipe(
          Effect.match({
            onSuccess: sessionID => ShellMessage.StartedLauncherSession({ sessionID, place }),
            onFailure: ({ message }) => ShellMessage.FailedLauncherSession({ message })
          })
        )
    })
  )
}

/** One worktree retired (never forced): what became of its branch and test databases. */
export class RetireProjectWorktree extends Command.Service<RetireProjectWorktree>()(
  'projects/RetireProjectWorktree',
  {
    args: { projectID: Schema.String, directory: Schema.String, name: Schema.String },
    success: ShellMessage
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const projects = yield* Projects

      return ({ projectID, directory, name }) =>
        projects.retire({ projectID, directory }).pipe(
          Effect.match({
            onSuccess: retired =>
              ShellMessage.FinishedProjectWrite({ text: retiredText(name, retired), ok: true }),
            onFailure: ({ message }) =>
              ShellMessage.FinishedProjectWrite({
                text: `Could not retire ${name}: ${message}`,
                ok: false
              })
          })
        )
    })
  )
}

const CleanupWorktree = Schema.Struct({
  directory: Schema.String,
  name: Schema.String,
  branch: Schema.NullOr(Schema.String)
})

/**
 * Clean up (and Retire all): the ticked worktrees retired one after another (each a git worktree
 * operation in the same repository), keeping their branches; then their branches and the ticked
 * old ones deleted in one call (one `git fetch`; the server deletes only what GitHub has); one
 * report for all.
 */
export class CleanUpProject extends Command.Service<CleanUpProject>()('projects/CleanUpProject', {
  args: {
    /** OpenCode's project, which Retire names (candidates are retirable only with one). */
    projectID: Schema.NullOr(Schema.String),
    /** The repository's primary checkout, where its branches are deleted. */
    repo: Schema.NullOr(Schema.String),
    worktrees: Schema.Array(CleanupWorktree),
    branches: Schema.Array(Schema.String)
  },
  success: ShellMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const projects = yield* Projects

      return ({ projectID, repo, worktrees, branches }) =>
        Effect.gen(function* () {
          const retireOne = (id: string, worktree: typeof CleanupWorktree.Type) =>
            projects
              .retire({ projectID: id, directory: worktree.directory, keepBranch: true })
              .pipe(
                Effect.match({
                  onSuccess: (value): RetireOutcome & { readonly freed: string | null } => ({
                    name: worktree.name,
                    error: undefined,
                    testDatabases: value.testDatabases,
                    freed: worktree.branch
                  }),
                  onFailure: ({ message }): RetireOutcome & { readonly freed: string | null } => ({
                    name: worktree.name,
                    error: message,
                    testDatabases: undefined,
                    freed: null
                  })
                })
              )

          // One after another: each removal is a git worktree operation in the same repository.
          const retired =
            projectID === null
              ? []
              : yield* Effect.forEach(worktrees, worktree => retireOne(projectID, worktree))

          const names = [
            ...retired.flatMap(outcome => (outcome.freed === null ? [] : [outcome.freed])),
            ...branches
          ]

          const deletion: {
            readonly outcomes: ReadonlyArray<BranchOutcome>
            readonly failure: string | undefined
          } =
            names.length === 0 || repo === null
              ? { outcomes: [], failure: undefined }
              : yield* projects
                  .deleteBranches({
                    repo,
                    branches: names.map(name => ({ kind: 'github' as const, name }))
                  })
                  .pipe(
                    Effect.match({
                      onSuccess: ({ branches: outcomes }) => ({ outcomes, failure: undefined }),
                      onFailure: ({ message }) => ({ outcomes: [], failure: message })
                    })
                  )

          const report = cleanupReport(retired, deletion.outcomes, deletion.failure)

          return ShellMessage.FinishedProjectWrite(report)
        })
    })
  )
}

/** One checked deletion per repository. A refusal in one must not skip the others. */
export class CleanUpOldBranches extends Command.Service<CleanUpOldBranches>()(
  'projects/CleanUpOldBranches',
  {
    args: {
      groups: Schema.Array(
        Schema.Struct({
          repo: Schema.String,
          name: Schema.String,
          branches: Schema.Array(Schema.String)
        })
      )
    },
    success: ShellMessage
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const projects = yield* Projects

      return ({ groups }) =>
        Effect.gen(function* () {
          const results = yield* Effect.forEach(
            groups,
            ({ repo, name, branches }) =>
              projects
                .deleteBranches({
                  repo,
                  branches: branches.map(branch => ({ kind: 'github', name: branch }))
                })
                .pipe(
                  Effect.match({
                    onFailure: ({ message }) => ({ deleted: 0, problems: [`${name}: ${message}`] }),
                    onSuccess: ({ branches: outcomes }) => ({
                      deleted: outcomes.filter(outcome => outcome.outcome === 'deleted').length,
                      problems: outcomes.flatMap(outcome =>
                        outcome.outcome === 'kept'
                          ? [`${name}: kept ${outcome.name} (${outcome.reason})`]
                          : []
                      )
                    })
                  })
                ),
            { concurrency: 3 }
          )

          const deleted = results.reduce((sum, result) => sum + result.deleted, 0)
          const problems = results.flatMap(result => result.problems)
          const summary = `Deleted ${plural(deleted, 'branch', 'branches')}`

          return ShellMessage.FinishedProjectWrite({
            text: [summary, ...problems].join('; '),
            ok: problems.length === 0
          })
        })
    })
  )
}

/** Branches only on this machine deleted, each only while its tip is the one shown. */
export class DeleteLocalBranches extends Command.Service<DeleteLocalBranches>()(
  'projects/DeleteLocalBranches',
  {
    args: {
      repo: Schema.String,
      branches: Schema.Array(Schema.Struct({ name: Schema.String, tip: Schema.String }))
    },
    success: ShellMessage
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const projects = yield* Projects

      return ({ repo, branches }) =>
        projects
          .deleteBranches({
            repo,
            branches: branches.map(branch => ({ kind: 'local' as const, ...branch }))
          })
          .pipe(
            Effect.match({
              onSuccess: ({ branches: outcomes }) =>
                ShellMessage.FinishedProjectWrite(localDeletionReport(outcomes)),
              onFailure: ({ message }) =>
                ShellMessage.FinishedProjectWrite({
                  text: `Could not delete branches: ${message}`,
                  ok: false
                })
            })
          )
    })
  )
}

/** Every session of a project deleted in OpenCode, for good. */
export class DeleteProjectSessions extends Command.Service<DeleteProjectSessions>()(
  'projects/DeleteProjectSessions',
  { args: { project: Schema.String, name: Schema.String }, success: ShellMessage }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const projects = yield* Projects

      return ({ project, name }) =>
        projects.deleteProject(project).pipe(
          Effect.match({
            onSuccess: () =>
              ShellMessage.FinishedProjectWrite({ text: `Deleted ${name}`, ok: true }),
            onFailure: ({ message }) =>
              ShellMessage.FinishedProjectWrite({
                text: `Could not delete ${name}: ${message}`,
                ok: false
              })
          })
        )
    })
  )
}
