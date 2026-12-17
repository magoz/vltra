import { sessionProjects } from './Board.ts'
import type { BoardRow, LiveVltra, SessionProject } from './Board.ts'
import { busySessions, isWithin } from './Checkouts.ts'
import { fuzzyScore, worktreeName } from './Palette.ts'
import { isSnoozed, isStuck } from './SessionState.ts'
import type { LauncherEntry, LauncherList, LauncherWorktree, LeftoverBranch } from './Vltra.ts'

// The Projects tab (DESIGN.md "Clients" → Web): a list of projects and the selected one's page.
// A project is OpenCode's (its sessions, `sessionProjects`) joined with the launcher's repository
// or folder on the host (its worktrees, their PRs and owners), or a repository or folder OpenCode
// has no sessions in. Pure, so the list, the quiet fold, the worktree stages and the clean-up
// candidates are tested without a page.

const day = 24 * 60 * 60 * 1000

/** A project with no activity for this long, and nothing needing you or working, is quiet. */
export const quietWindow = 30 * day

/**
 * Where a worktree stands: work going on (a root session there working, blocked, finished or
 * snoozed), in review (an open PR), idle (no PR, or not known), or merged (its PR merged or
 * closed: it can go). Its filter chips, in this order.
 */
export const worktreeStages = ['progress', 'review', 'idle', 'merged'] as const

export type WorktreeStage = (typeof worktreeStages)[number]

/** A project's worktree (never its primary checkout) as the page lists it. */
export type WorktreeLine = {
  readonly directory: string
  /** Its branch, else its folder. */
  readonly name: string
  /**
   * The launcher's facts (owner, PR); none for a worktree known only from its sessions (before the
   * launcher's list loads, or one it does not list).
   */
  readonly worktree: LauncherWorktree | undefined
  readonly stage: WorktreeStage
  /** Root sessions there: blocked or finished and not snoozed. */
  readonly needYou: number
  readonly working: number
  readonly snoozed: number
  readonly done: number
  /** Latest agent activity there, if any. */
  readonly activeAt: number | undefined
  /**
   * Vltra can retire it: on a branch (dotfiles-owned or Pi-made, `retireRefusal`) and nothing going
   * on there (not in progress, nothing busy), so a snoozed session's worktree stays until it is
   * handled.
   */
  readonly retirable: boolean
  /** Why Vltra cannot retire it, beyond being in progress; none when it can. */
  readonly kept: KeptReason | undefined
}

/**
 * Why Vltra keeps a worktree: a subagent still busy there, no branch (detached; `worktree-manage`
 * refuses those), no OpenCode project to name (Retire needs one), or the launcher does not list it.
 * What only `worktree-manage` can tell (uncommitted changes, a Herdr pane there) shows when
 * retiring, per worktree.
 */
export const keptReasons = ['busy', 'detached', 'no-project', 'unlisted'] as const

export type KeptReason = (typeof keptReasons)[number]

/** What a project holds, for its list row and page. */
export type ProjectCounts = {
  /** Root sessions blocked, or finished and not snoozed. */
  readonly needYou: number
  readonly working: number
  readonly snoozed: number
  readonly done: number
  /** Worktrees with an open PR. */
  readonly openPrs: number
  /** Worktrees by stage (the chips' counts). */
  readonly stages: Readonly<Record<WorktreeStage, number>>
  /** Merged or closed worktrees Vltra can retire (dotfiles-owned and Pi-made alike). */
  readonly toRetire: number
  /** Merged or closed worktrees Vltra cannot retire, by why. */
  readonly kept: Readonly<Record<KeptReason, number>>
  /** Leftover branches (no worktree) whose commits GitHub has: Clean up deletes them. */
  readonly oldBranches: number
  /** Leftover branches whose commits are only on this machine: their own confirmation. */
  readonly localBranches: number
}

export type ProjectSummary = {
  /**
   * `?project=`: its sessions' `projectKey`; for a repository or folder with no sessions, its
   * OpenCode project, else its directory.
   */
  readonly id: string
  readonly name: string
  /** "Other": every session outside a repository. */
  readonly other: boolean
  /** The launcher's repository or folder, when it is one on the host. */
  readonly entry: LauncherEntry | undefined
  /** Its folder (the repository's primary checkout); none for Other. */
  readonly directory: string | undefined
  /** OpenCode's project, which Retire names; none for Other or a folder OpenCode never opened. */
  readonly projectID: string | undefined
  /** It has sessions filed under `id`: Agents can filter to it, Delete can remove them. */
  readonly filed: boolean
  /** Root sessions, newest first. */
  readonly rows: ReadonlyArray<BoardRow>
  /** Latest activity: its sessions', or the launcher's for the checkouts. */
  readonly latest: number | undefined
  readonly counts: ProjectCounts
  /** Its worktrees, newest activity first. */
  readonly worktrees: ReadonlyArray<WorktreeLine>
}

/** The list: active projects, then the quiet ones folded into one row. */
export type ProjectList = {
  readonly active: ReadonlyArray<ProjectSummary>
  readonly quiet: ReadonlyArray<ProjectSummary>
}

const needsYou = (item: BoardRow, now: number) =>
  item.row.state === 'blocked' || (item.row.state === 'finished' && !isSnoozed(item.row, now))

/** Root sessions by state; snoozed ones count only as snoozed. */
const tally = (rows: ReadonlyArray<BoardRow>, now: number) => ({
  needYou: rows.filter(item => needsYou(item, now)).length,
  working: rows.filter(item => item.row.state === 'working').length,
  snoozed: rows.filter(item => isSnoozed(item.row, now)).length,
  done: rows.filter(item => item.row.state === 'handled').length
})

const stageOf = (
  sessions: ReturnType<typeof tally>,
  worktree: LauncherWorktree | undefined
): WorktreeStage => {
  if (sessions.needYou + sessions.working + sessions.snoozed > 0) return 'progress'

  switch (worktree?.pr.state) {
    case 'open':
      return 'review'
    case 'merged':
    case 'closed':
      return 'merged'
    case 'none':
    case 'unknown':
    case undefined:
      return 'idle'
  }
}

const maxOf = (values: ReadonlyArray<number | undefined>): number | undefined =>
  values.reduce<number | undefined>(
    (best, value) => (value === undefined || (best !== undefined && best >= value) ? best : value),
    undefined
  )

const line = (
  directory: string,
  name: string,
  worktree: LauncherWorktree | undefined,
  rows: ReadonlyArray<BoardRow>,
  retirer: string | undefined,
  now: number
): WorktreeLine => {
  const there = rows.filter(item => isWithin(item.row.directory, directory))
  const sessions = tally(there, now)
  const stage = stageOf(sessions, worktree)
  const kept = keptBy(directory, worktree, there, retirer)

  return {
    directory,
    name,
    worktree,
    stage,
    ...sessions,
    activeAt: maxOf([worktree?.activeAt, ...there.map(item => item.row.activeAt)]),
    retirable: stage !== 'progress' && kept === undefined,
    kept
  }
}

const keptBy = (
  directory: string,
  worktree: LauncherWorktree | undefined,
  there: ReadonlyArray<BoardRow>,
  retirer: string | undefined
): KeptReason | undefined => {
  if (retirer === undefined) return 'no-project'

  if (worktree === undefined) return 'unlisted'

  if (worktree.branch === undefined) return 'detached'

  const busy = busySessions(
    there.map(item => item.row),
    directory
  )

  return busy.length > 0 ? 'busy' : undefined
}

/**
 * The project's worktrees: the launcher's, then any its sessions run in that the launcher does
 * not list (yet), from the sessions still going on. The primary checkout is not one.
 */
const worktreeLines = (
  live: LiveVltra,
  entry: LauncherEntry | undefined,
  rows: ReadonlyArray<BoardRow>,
  retirer: string | undefined,
  now: number
): ReadonlyArray<WorktreeLine> => {
  const listed = (entry?.worktrees ?? []).map(worktree =>
    line(worktree.directory, worktreeName(worktree), worktree, rows, retirer, now)
  )

  const unlisted = new Map<string, string>()

  for (const item of rows) {
    const { directory } = item.row

    if (
      item.row.state !== 'handled' &&
      live.worktrees.get(directory) === 'worktree' &&
      !listed.some(known => isWithin(directory, known.directory))
    ) {
      unlisted.set(directory, item.worktree ?? directory)
    }
  }

  const extra = Array.from(unlisted, ([directory, name]) =>
    line(directory, name, undefined, rows, retirer, now)
  )

  return [...listed, ...extra].toSorted(
    (left, right) =>
      (right.activeAt ?? 0) - (left.activeAt ?? 0) || left.name.localeCompare(right.name)
  )
}

/** The repository's leftover branches (none for a folder, Other, or before the list loads). */
const leftoversOf = (entry: LauncherEntry | undefined): ReadonlyArray<LeftoverBranch> =>
  entry?.kind === 'repo' ? (entry.branches ?? []) : []

const countsOf = (
  rows: ReadonlyArray<BoardRow>,
  worktrees: ReadonlyArray<WorktreeLine>,
  leftovers: ReadonlyArray<LeftoverBranch>,
  now: number
): ProjectCounts => {
  const merged = worktrees.filter(worktree => worktree.stage === 'merged')

  return {
    ...tally(rows, now),
    openPrs: worktrees.filter(worktree => worktree.worktree?.pr.state === 'open').length,
    stages: {
      progress: worktrees.filter(worktree => worktree.stage === 'progress').length,
      review: worktrees.filter(worktree => worktree.stage === 'review').length,
      idle: worktrees.filter(worktree => worktree.stage === 'idle').length,
      merged: merged.length
    },
    toRetire: merged.filter(worktree => worktree.retirable).length,
    kept: {
      busy: merged.filter(worktree => worktree.kept === 'busy').length,
      detached: merged.filter(worktree => worktree.kept === 'detached').length,
      'no-project': merged.filter(worktree => worktree.kept === 'no-project').length,
      unlisted: merged.filter(worktree => worktree.kept === 'unlisted').length
    },
    oldBranches: leftovers.filter(branch => branch.onGitHub === true).length,
    localBranches: leftovers.filter(branch => branch.onGitHub === false).length
  }
}

/** The launcher's entry for a project with sessions: by OpenCode project, else by directory. */
const entryFor = (
  entries: ReadonlyArray<LauncherEntry>,
  id: string,
  directory: string | undefined
): LauncherEntry | undefined =>
  entries.find(entry => entry.kind === 'repo' && entry.projectID === id) ??
  (directory === undefined ? undefined : entries.find(entry => entry.directory === directory))

/** A project's sources: its sessions (and the launcher's entry, if any), or the entry alone. */
type Source =
  | { readonly project: SessionProject; readonly entry: LauncherEntry | undefined }
  | { readonly project: undefined; readonly entry: LauncherEntry }

const summaryOf = (live: LiveVltra, now: number, source: Source): ProjectSummary => {
  const { project, entry } = source
  const other = project?.other ?? false
  const rows = project?.rows ?? []
  const entryProject = entry?.kind === 'repo' ? entry.projectID : undefined
  const projectID = other ? undefined : (entryProject ?? project?.id)
  const worktrees = other ? [] : worktreeLines(live, entry, rows, projectID, now)

  const directory =
    source.project === undefined
      ? source.entry.directory
      : other
        ? undefined
        : (entry?.directory ?? live.projects.get(source.project.id)?.directory)

  return {
    id: source.project === undefined ? (entryProject ?? source.entry.directory) : source.project.id,
    name: source.project === undefined ? source.entry.name : source.project.name,
    other,
    entry,
    directory,
    projectID,
    filed: project !== undefined,
    rows,
    latest: maxOf([project?.latest, entry?.lastActivity]),
    counts: countsOf(rows, worktrees, other ? [] : leftoversOf(entry), now),
    worktrees
  }
}

const isQuiet = (summary: ProjectSummary, now: number) =>
  summary.counts.needYou === 0 &&
  summary.counts.working === 0 &&
  (summary.latest === undefined || now - summary.latest >= quietWindow)

/**
 * The Projects list as of `now`: every project with sessions joined with its launcher entry
 * (`list`; none before it loads), then the launcher's repositories and folders without sessions;
 * by latest activity, "Other" last; those quiet for `quietWindow` with nothing needing you or
 * working fold at the end, in the same order.
 */
export const buildProjectList = (
  live: LiveVltra,
  list: LauncherList | undefined,
  now: number
): ProjectList => {
  const entries = list?.entries ?? []
  const used = new Set<string>()

  const withSessions = sessionProjects(live).map(project => {
    const entry = project.other
      ? undefined
      : entryFor(entries, project.id, live.projects.get(project.id)?.directory)

    if (entry !== undefined) used.add(entry.directory)

    return summaryOf(live, now, { project, entry })
  })

  const hostOnly = entries
    .filter(entry => !used.has(entry.directory))
    .map(entry => summaryOf(live, now, { project: undefined, entry }))

  const all = [...withSessions, ...hostOnly].toSorted(
    (left, right) =>
      Number(left.other) - Number(right.other) ||
      (right.latest ?? 0) - (left.latest ?? 0) ||
      left.name.localeCompare(right.name)
  )

  return {
    active: all.filter(summary => !isQuiet(summary, now)),
    quiet: all.filter(summary => isQuiet(summary, now))
  }
}

/** The list's rows in order: the active ones, then the quiet ones while their fold is open. */
export const listedProjects = (
  list: ProjectList,
  quietShown: boolean
): ReadonlyArray<ProjectSummary> => (quietShown ? [...list.active, ...list.quiet] : list.active)

/** The projects whose name matches `query` (`fuzzyScore`), best first; ties keep the list's order. */
export const findProjects = (list: ProjectList, query: string): ReadonlyArray<ProjectSummary> =>
  [...list.active, ...list.quiet]
    .flatMap((summary, index) => {
      const score = fuzzyScore(query, summary.name)

      return score === undefined ? [] : [{ summary, index, score }]
    })
    .toSorted((left, right) => right.score - left.score || left.index - right.index)
    .map(match => match.summary)

/** One part of a muted line, green when it is about you. */
export type MetaPart = { readonly text: string; readonly green: boolean }

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * A list row's line: `2 need you` (green), `1 working`, `2 PRs` (open), `14 to retire`, each only
 * when any; with none of them, what there is: `folder · 9 done`, `5 idle worktrees`, `27 done`.
 */
export const projectMeta = (summary: ProjectSummary): ReadonlyArray<MetaPart> => {
  const { counts } = summary

  const parts = [
    ...(counts.needYou === 0
      ? []
      : [{ text: counted(counts.needYou, 'needs you', 'need you'), green: true }]),
    ...(counts.working === 0 ? [] : [{ text: `${counts.working} working`, green: false }]),
    ...(counts.openPrs === 0 ? [] : [{ text: counted(counts.openPrs, 'PR', 'PRs'), green: false }]),
    ...(counts.toRetire === 0 ? [] : [{ text: `${counts.toRetire} to retire`, green: false }])
  ]

  if (parts.length > 0) return parts

  const done = counts.done === 0 ? [] : [{ text: `${counts.done} done`, green: false }]

  if (summary.entry?.kind === 'folder') return [{ text: 'folder', green: false }, ...done]

  if (counts.stages.idle > 0) {
    return [{ text: counted(counts.stages.idle, 'idle worktree', 'idle worktrees'), green: false }]
  }

  return done.length > 0 ? done : [{ text: 'no sessions yet', green: false }]
}

/**
 * The page's Now section: root sessions blocked, then finished (newest first), working (stuck
 * first, then newest), then snoozed (the soonest back first).
 */
export const nowRows = (summary: ProjectSummary, now: number): ReadonlyArray<BoardRow> => {
  const { rows } = summary
  const inState = (state: BoardRow['row']['state']) => rows.filter(item => item.row.state === state)

  return [
    ...inState('blocked'),
    ...inState('finished').filter(item => !isSnoozed(item.row, now)),
    ...inState('working').toSorted(
      (left, right) => Number(isStuck(right.row, now)) - Number(isStuck(left.row, now))
    ),
    ...rows
      .filter(item => isSnoozed(item.row, now))
      .toSorted((left, right) => (left.row.snoozedUntil ?? 0) - (right.row.snoozedUntil ?? 0))
  ]
}

/** The page's Done section: handled sessions, newest first. */
export const doneRows = (summary: ProjectSummary): ReadonlyArray<BoardRow> =>
  summary.rows.filter(item => item.row.state === 'handled')

/** The chip a page opens on: the first stage with any worktree, in chip order. */
export const defaultStage = (counts: ProjectCounts): WorktreeStage =>
  worktreeStages.find(stage => counts.stages[stage] > 0) ?? 'progress'

/** The worktrees behind `stage`'s chip. */
export const stageLines = (
  summary: ProjectSummary,
  stage: WorktreeStage
): ReadonlyArray<WorktreeLine> => summary.worktrees.filter(worktree => worktree.stage === stage)

/**
 * What Clean up retires: merged or closed worktrees Vltra can retire, dotfiles-owned and Pi-made
 * alike (never busy ones).
 */
export const cleanupCandidates = (summary: ProjectSummary): ReadonlyArray<WorktreeLine> =>
  stageLines(summary, 'merged').filter(worktree => worktree.retirable)

/**
 * Clean up's old branches: the repository's leftover branches (checked out nowhere, not the
 * default) whose commits GitHub has, as the list last saw them; deleting checks again.
 */
export const oldBranchesOf = (entry: LauncherEntry | undefined): ReadonlyArray<LeftoverBranch> =>
  leftoversOf(entry).filter(branch => branch.onGitHub === true)

export const oldBranches = (summary: ProjectSummary): ReadonlyArray<LeftoverBranch> =>
  summary.other ? [] : oldBranchesOf(summary.entry)

/**
 * The leftover branches only on this machine (their commits on no origin branch and in no PR's
 * head), newest commit first: the only-local box deletes them, each only while its tip is unmoved.
 */
export const localBranches = (summary: ProjectSummary): ReadonlyArray<LeftoverBranch> =>
  summary.other ? [] : leftoversOf(summary.entry).filter(branch => branch.onGitHub === false)

/**
 * Clean up's verb for what it would do: `Retire` worktrees, `Delete` branches, `Clean up` both.
 */
export const cleanupVerb = (worktrees: number, branches: number): string =>
  branches === 0 ? 'Retire' : worktrees === 0 ? 'Delete' : 'Clean up'

/** Clean up's headline: `51 merged or closed, 23 old branches.`, each part only when any. */
export const cleanupHeadline = (counts: ProjectCounts): string => {
  const parts = [
    ...(counts.stages.merged === 0 ? [] : [`${counts.stages.merged} merged or closed`]),
    ...(counts.oldBranches === 0 ? [] : [counted(counts.oldBranches, 'old branch', 'old branches')])
  ]

  return parts.length === 0 ? '' : `${parts.join(', ')}.`
}

const keptWords: Readonly<Record<KeptReason, string>> = {
  busy: 'busy',
  detached: 'detached',
  'no-project': 'not in OpenCode',
  unlisted: 'not listed'
}

/**
 * Clean up's note on the merged or closed worktrees Vltra cannot retire, only when any:
 * ` 3 stay: 1 busy, 2 detached.`
 */
export const keptText = (counts: ProjectCounts): string => {
  const parts = keptReasons.flatMap(reason =>
    counts.kept[reason] === 0 ? [] : [`${counts.kept[reason]} ${keptWords[reason]}`]
  )

  const total = keptReasons.reduce((sum, reason) => sum + counts.kept[reason], 0)

  return total === 0 ? '' : ` ${total} ${total === 1 ? 'stays' : 'stay'}: ${parts.join(', ')}.`
}

/**
 * Where a session runs, as the page's rows say it: its worktree's branch (else its label), the
 * directory in Other, nothing in the primary checkout.
 */
export const placeOf = (summary: ProjectSummary, item: BoardRow): string | undefined => {
  if (summary.other) return homePath(item.row.directory)

  return (
    summary.worktrees.find(worktree => isWithin(item.row.directory, worktree.directory))?.name ??
    item.worktree
  )
}

/** `/home/me/dev/x` as `~/dev/x` (also macOS's `/Users/me`). */
export const homePath = (directory: string): string =>
  directory.replace(/^\/(?:home|Users)\/[^/]+(?=\/|$)|^\/root(?=\/|$)/, '~')

/** Whether `title` holds every word of `query`, any case (the Done section's search). */
export const matchesTitle = (query: string, title: string): boolean => {
  const text = title.toLowerCase()

  return query
    .toLowerCase()
    .split(/\s+/)
    .every(word => text.includes(word))
}
