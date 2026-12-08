import { busyStates } from './Checkouts.ts'
import type { ProjectSummary } from './ProjectsView.ts'
import type { BranchOutcome, RetiredWorktree, TestDatabases } from './Vltra.ts'
import { plural } from './VltraFormat.ts'

// What a project page's writes say (DESIGN.md "Launcher and worktrees" → Retire, Branches): why
// one cannot run, its confirmation's words, and the one toast each run ends with. Pure, shared by
// both clients.

/** Done sessions a project page shows at a time (`N more` adds as many). */
export const donePage = 20

/** Rows a confirmation's checklist shows before `N more`. */
export const checkFold = 5

/** What deleting a branch only on this machine loses, said in its confirmation. */
export const lossWarning =
  'Their commits exist nowhere else; Git drops them for good after about two weeks.'

/** Why Retire (or Delete project) is disabled: sessions there still work or wait on me. */
export const busyReason = (count: number) =>
  `${count} ${count === 1 ? 'session there is' : 'sessions there are'} working or blocked`

/**
 * Why a project cannot be deleted, if it cannot: it has no sessions to delete, or some are
 * working or blocked.
 */
export const deleteBlocker = (project: ProjectSummary): string | undefined => {
  if (!project.filed) return 'No sessions to delete'

  const busy = project.rows.filter(item => busyStates.includes(item.row.state)).length

  return busy === 0 ? undefined : busyReason(busy)
}

const testDatabasesCount = (count: number, volumes = 0) =>
  [
    ...(count === 0 ? [] : [count === 1 ? 'test database' : `${count} test databases`]),
    ...(volumes === 0 ? [] : [volumes === 1 ? 'volume' : `${volumes} volumes`])
  ].join(' and ')

/** `test database removed`, `2 test databases and volume kept: Docker could not remove it`, … */
export const testDatabasesText = (testDatabases: TestDatabases): string => {
  switch (testDatabases.outcome) {
    case 'removed':
      return `${testDatabasesCount(testDatabases.count, testDatabases.volumes)} removed`
    case 'kept':
      return `${testDatabasesCount(testDatabases.count, testDatabases.volumes)} kept: ${testDatabases.reason}`
    case 'unchecked':
      return `test databases not checked: ${testDatabases.reason}`
  }
}

/**
 * The toast after a retirement: `Retired feat/x`, then what became of its branch (deleted, or kept
 * and why: `branch kept: 3 commits only on this machine`) and its test databases (`test database
 * removed`, `test databases not checked: Docker unreachable`).
 */
export const retiredText = (name: string, retired: RetiredWorktree): string => {
  const { branch, testDatabases } = retired

  const head =
    branch === undefined
      ? `Retired ${name}`
      : branch.outcome === 'deleted'
        ? `Retired ${name} and deleted its branch`
        : `Retired ${name}; branch kept: ${branch.reason}`

  return testDatabases === undefined ? head : `${head}; ${testDatabasesText(testDatabases)}`
}

/** One retirement of a Clean up run: its name, why it failed, or its test databases' fate. */
export type RetireOutcome = {
  readonly name: string
  readonly error: string | undefined
  readonly testDatabases: TestDatabases | undefined
}

/** Containers and named volumes, added up. */
type DockerCounts = { readonly count: number; readonly volumes: number }

const addCounts = (
  a: DockerCounts,
  b: { readonly count: number; readonly volumes?: number | undefined }
): DockerCounts => ({ count: a.count + b.count, volumes: a.volumes + (b.volumes ?? 0) })

/** `4 test databases`, `2 test databases and 1 volume`, `1 volume`. */
const countsText = ({ count, volumes }: DockerCounts) =>
  [
    ...(count === 0 ? [] : [plural(count, 'test database', 'test databases')]),
    ...(volumes === 0 ? [] : [plural(volumes, 'volume', 'volumes')])
  ].join(' and ')

/**
 * The test databases (and volumes) the run removed, and what it left with why (`kept 2 test
 * databases (Docker could not remove it)`, `test databases not checked (Docker unreachable)`),
 * each reason once.
 */
const testDatabaseParts = (retired: ReadonlyArray<RetireOutcome>) => {
  const outcomes = retired.flatMap(outcome =>
    outcome.testDatabases === undefined ? [] : [outcome.testDatabases]
  )

  const none: DockerCounts = { count: 0, volumes: 0 }

  const removed = outcomes.reduce<DockerCounts>(
    (total, outcome) => (outcome.outcome === 'removed' ? addCounts(total, outcome) : total),
    none
  )

  const kept = new Map<string, DockerCounts>()
  const unchecked = new Set<string>()

  for (const outcome of outcomes) {
    if (outcome.outcome === 'kept') {
      kept.set(outcome.reason, addCounts(kept.get(outcome.reason) ?? none, outcome))
    }

    if (outcome.outcome === 'unchecked') unchecked.add(outcome.reason)
  }

  return {
    done: removed.count + removed.volumes === 0 ? [] : [`removed ${countsText(removed)}`],
    problems: [
      ...[...kept].map(([reason, counts]) => `kept ${countsText(counts)} (${reason})`),
      ...[...unchecked].map(reason => `test databases not checked (${reason})`)
    ]
  }
}

const keptParts = (outcomes: ReadonlyArray<BranchOutcome>) =>
  outcomes.flatMap(outcome =>
    outcome.outcome === 'kept' ? [`${outcome.name} (${outcome.reason})`] : []
  )

/** A run's toast: its words, and whether it all went (a success toast) or not (an error one). */
export type RunReport = { readonly text: string; readonly ok: boolean }

/**
 * One toast for a Clean up (or Retire all) run: `Retired 3 worktrees, deleted 25 branches, removed
 * 2 test databases`, or how many of each went, then what could not be retired and which branches
 * and test databases stayed, with why.
 */
export const cleanupReport = (
  retired: ReadonlyArray<RetireOutcome>,
  branches: ReadonlyArray<BranchOutcome>,
  branchFailure: string | undefined
): RunReport => {
  const failed = retired.filter(outcome => outcome.error !== undefined)
  const deleted = branches.filter(outcome => outcome.outcome === 'deleted').length
  const kept = keptParts(branches)
  const databases = testDatabaseParts(retired)

  const done = [
    ...(retired.length === 0
      ? []
      : [
          failed.length === 0
            ? `Retired ${plural(retired.length, 'worktree', 'worktrees')}`
            : `Retired ${retired.length - failed.length} of ${retired.length}`
        ]),
    ...(branches.length === 0
      ? []
      : [
          deleted === branches.length
            ? `deleted ${plural(deleted, 'branch', 'branches')}`
            : `deleted ${deleted} of ${plural(branches.length, 'branch', 'branches')}`
        ]),
    ...databases.done
  ].join(', ')

  const problems = [
    ...(failed.length === 0
      ? []
      : [
          `could not retire ${failed.map(outcome => `${outcome.name} (${outcome.error})`).join(', ')}`
        ]),
    ...(kept.length === 0 ? [] : [`kept ${kept.join(', ')}`]),
    ...databases.problems,
    ...(branchFailure === undefined ? [] : [`could not delete branches: ${branchFailure}`])
  ]

  const text = [done.charAt(0).toUpperCase() + done.slice(1), ...problems]
    .filter(part => part !== '')
    .join('; ')

  return { text, ok: failed.length === 0 && branchFailure === undefined }
}

/**
 * The toast after deleting branches only on this machine: `Deleted 2 branches`, or how many went
 * and which the server kept, with why.
 */
export const localDeletionReport = (outcomes: ReadonlyArray<BranchOutcome>): RunReport => {
  const deleted = outcomes.filter(outcome => outcome.outcome === 'deleted').length
  const kept = keptParts(outcomes)

  return kept.length === 0
    ? { text: `Deleted ${plural(deleted, 'branch', 'branches')}`, ok: true }
    : { text: `Deleted ${deleted} of ${outcomes.length}; kept ${kept.join(', ')}`, ok: false }
}

/** Clean up's confirmation title: `Retire 3 worktrees`, `Delete 23 old branches`, or both. */
export const cleanupTitle = (worktrees: number, branches: number) =>
  branches === 0
    ? `Retire ${plural(worktrees, 'worktree', 'worktrees')}`
    : worktrees === 0
      ? `Delete ${plural(branches, 'old branch', 'old branches')}`
      : `Clean up ${plural(worktrees, 'worktree', 'worktrees')}, ${plural(branches, 'branch', 'branches')}`

/** Clean up's line under the desktop dialog's title. */
export const cleanupDescription = (worktrees: number, branches: number) =>
  [
    ...(worktrees === 0 ? [] : ['Merged or closed, nothing running there.']),
    ...(branches === 0 ? [] : ['Old branches: no worktree, commits on GitHub.']),
    'Untick any to keep.'
  ].join(' ')

/** Retire all's stages: what Clean up leaves alone. */
export type RetireAllStage = 'idle' | 'review'

/** Retire all's line under the desktop dialog's title. */
export const retireAllDescription = (stage: RetireAllStage) =>
  `${stage === 'idle' ? 'No PR, nothing running there.' : 'An open PR; the PR stays open on GitHub.'} Untick any to keep.`

/** Retire all's title: `Retire 5 idle worktrees`, `Retire 2 in-review worktrees`. */
export const retireAllTitle = (stage: RetireAllStage, count: number) => {
  const kind = stage === 'idle' ? 'idle' : 'in-review'

  return `Retire ${plural(count, `${kind} worktree`, `${kind} worktrees`)}`
}

/** The note in a Clean up confirmation (worktrees: a dirty checkout stays, sessions go). */
export const cleanupNote = (worktrees: number) =>
  `Branches go only if GitHub has their commits, checked again now${worktrees === 0 ? '.' : '; a checkout with uncommitted changes is kept; sessions there become “folder deleted”.'}`

/** The only-local confirmation's line under the desktop dialog's title. */
export const localBranchesDescription =
  'No worktree; their commits are on no GitHub branch or PR. Untick any to keep.'
