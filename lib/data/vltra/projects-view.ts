import { sessionProjects } from '@/lib/data/vltra/board'
import type { BoardRow, LiveVltra, SessionProject } from '@/lib/data/vltra/board'
import { busySessions, isWithin } from '@/lib/data/vltra/checkouts'
import { fuzzyScore, worktreeName } from '@/lib/data/vltra/palette'
import { isSnoozed, isStuck } from '@/lib/data/vltra/state'
import type { LauncherEntry, LauncherList, LauncherWorktree } from '@/lib/data/vltra/types'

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
   * Vltra can retire it: marker-owned (`retireRefusal`) and nothing going on there (not in
   * progress, nothing busy), so a snoozed session's worktree stays until it is handled.
   */
  readonly retirable: boolean
}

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
  /** Merged or closed worktrees Vltra can retire. */
  readonly toRetire: number
  /** Merged or closed worktrees Pi/Herdr made (retired there). */
  readonly byPi: number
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

  return {
    directory,
    name,
    worktree,
    stage,
    ...sessions,
    activeAt: maxOf([worktree?.activeAt, ...there.map(item => item.row.activeAt)]),
    retirable:
      retirer !== undefined &&
      worktree?.owner === 'dotfiles' &&
      stage !== 'progress' &&
      busySessions(
        there.map(item => item.row),
        directory
      ).length === 0
  }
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

const countsOf = (
  rows: ReadonlyArray<BoardRow>,
  worktrees: ReadonlyArray<WorktreeLine>,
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
    byPi: merged.filter(
      worktree => worktree.worktree?.owner === 'other' && worktree.worktree.branch !== undefined
    ).length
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
    counts: countsOf(rows, worktrees, now),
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

/** What Clean up retires: merged or closed worktrees Vltra can retire (never busy ones). */
export const cleanupCandidates = (summary: ProjectSummary): ReadonlyArray<WorktreeLine> =>
  stageLines(summary, 'merged').filter(worktree => worktree.retirable)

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
