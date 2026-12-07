import { canMarkDone, countRows, isSnoozed, isStuck } from '@/lib/data/vltra/state'
import type {
  VltraChange,
  VltraConnection,
  VltraCounts,
  VltraRow,
  VltraSnapshot,
  VltraState,
  Launch,
  WorktreeKind
} from '@/lib/data/vltra/types'

// The dashboard's client-side view of the vltra: a flat row map kept live from `vltra.changed`
// events, and what the pages derive from it (DESIGN.md "Clients"): the Agents tab (the needs-me
// list, then its Working, Snoozed and Done sections) and the projects with sessions (Projects
// builds its list and pages on them in `projects-view.ts`). Pure, so it runs (and is tested)
// anywhere.

export type ProjectInfo = { readonly name: string; readonly directory: string }

export type LiveVltra = {
  readonly connection: VltraConnection
  readonly rows: ReadonlyMap<string, VltraRow>
  readonly projects: ReadonlyMap<string, ProjectInfo>
  /** Worktree kind by directory, as last reported by a snapshot. */
  readonly worktrees: ReadonlyMap<string, WorktreeKind>
  /** The launcher's launches (provisioning, failed, recently ready), oldest first. */
  readonly launches: ReadonlyArray<Launch>
}

export const fromSnapshot = (snapshot: VltraSnapshot): LiveVltra => ({
  connection: snapshot.connection,
  rows: new Map(
    snapshot.projects.flatMap(project =>
      project.worktrees.flatMap(worktree => worktree.rows.map(row => [row.id, row] as const))
    )
  ),
  projects: new Map(
    snapshot.projects.map(
      project => [project.id, { name: project.name, directory: project.directory }] as const
    )
  ),
  worktrees: new Map(
    snapshot.projects.flatMap(project =>
      project.worktrees.map(worktree => [worktree.directory, worktree.kind] as const)
    )
  ),
  launches: snapshot.launches
})

export type AppliedChange = { readonly live: LiveVltra; readonly stale: boolean }

/**
 * Applies one `vltra.changed` event. `stale` is true when a row belongs to a project the client
 * has not seen (its name is only in a snapshot), so the caller should reload the snapshot.
 */
export const applyChange = (live: LiveVltra, change: VltraChange): AppliedChange => {
  const rows = new Map(live.rows)

  for (const id of change.removed) rows.delete(id)

  for (const row of change.rows) rows.set(row.id, row)

  return {
    live: {
      ...live,
      connection: change.connection,
      rows,
      launches: change.launches ?? live.launches
    },
    stale: change.rows.some(row => !live.projects.has(row.projectID))
  }
}

/**
 * An optimistic Handled / Undo / Reopen: show `row` as `target` until the server sends anything
 * new for it (a different row object), then trust the server again.
 */
export type RowChange =
  | { readonly target: 'handled' }
  | { readonly target: 'finished' }
  | { readonly target: 'snoozed'; readonly until: number }
  | { readonly target: 'awake' }

export type RowOverride = RowChange & { readonly base: VltraRow }

const overridden = (row: VltraRow, change: RowChange): VltraRow => {
  switch (change.target) {
    case 'handled': {
      if (!canMarkDone(row)) return row

      const { snoozedUntil: _snoozed, ...rest } = row

      return { ...rest, state: 'handled', ownState: 'handled', handled: row.idle }
    }

    case 'finished': {
      if (row.state !== 'handled' || row.idle === undefined) return row

      const { handled: _handled, ...rest } = row

      return { ...rest, state: 'finished', ownState: 'finished' }
    }

    case 'snoozed':
      return row.state === 'finished' ? { ...row, snoozedUntil: change.until } : row
    case 'awake': {
      const { snoozedUntil: _snoozed, ...rest } = row

      return rest
    }
  }
}

/** The live vltra with pending optimistic overrides applied (only to unchanged rows). */
export const withOverrides = (
  live: LiveVltra,
  overrides: ReadonlyMap<string, RowOverride>
): LiveVltra => {
  const active = Array.from(overrides).filter(
    ([id, override]) => live.rows.get(id) === override.base
  )

  if (active.length === 0) return live

  const rows = new Map(live.rows)

  for (const [id, override] of active) rows.set(id, overridden(override.base, override))

  return { ...live, rows }
}

const lastSegment = (directory: string) =>
  directory.split('/').findLast(segment => segment !== '') ?? directory

/** A row with the names it is shown under: project and (non-root) worktree. */
export type BoardRow = {
  readonly row: VltraRow
  readonly project: string
  /** Worktree or subdirectory label; undefined for the project's own checkout. */
  readonly worktree: string | undefined
}

export const worktreeLabel = (
  live: LiveVltra,
  row: Pick<VltraRow, 'projectID' | 'directory'>
): string | undefined => {
  const project = live.projects.get(row.projectID)
  const kind = live.worktrees.get(row.directory)

  if (kind === 'root' || row.directory === project?.directory) return undefined

  if (kind === 'directory' && project !== undefined) {
    const prefix = project.directory.endsWith('/') ? project.directory : `${project.directory}/`

    if (row.directory.startsWith(prefix)) return row.directory.slice(prefix.length)
  }

  // A worktree's folder repeats its repository's (`acme-feat-x`): the rest is enough.
  const folder = lastSegment(row.directory)
  const prefix = project === undefined ? undefined : `${lastSegment(project.directory)}-`

  return prefix !== undefined && folder.startsWith(prefix) && folder.length > prefix.length
    ? folder.slice(prefix.length)
    : folder
}

/** OpenCode's `global` project (sessions outside any repository) has `/` as its directory. */
export const isOtherProject = (live: LiveVltra, row: Pick<VltraRow, 'projectID'>): boolean =>
  live.projects.get(row.projectID)?.directory === '/'

/**
 * Sessions of the global project, and of projects the client does not know yet, are named by
 * their directory.
 */
export const boardRow = (live: LiveVltra, row: VltraRow): BoardRow => {
  const project = live.projects.get(row.projectID)

  return project === undefined || isOtherProject(live, row)
    ? { row, project: lastSegment(row.directory), worktree: undefined }
    : { row, project: project.name, worktree: worktreeLabel(live, row) }
}

/** The "Other" project's id in the grid and in `?project=`: every session outside a repository. */
export const otherProjectID = 'other'

/** The project a row is filed under: its own, or "Other" for sessions outside a repository. */
export const projectKey = (live: LiveVltra, row: Pick<VltraRow, 'projectID'>): string =>
  isOtherProject(live, row) ? otherProjectID : row.projectID

/**
 * A `projectKey`'s display name, also for a project with no sessions left; a folder's (Projects
 * names a checkout OpenCode never opened by its directory) is its last segment.
 */
export const projectName = (live: LiveVltra, id: string): string =>
  id === otherProjectID
    ? 'Other'
    : (live.projects.get(id)?.name ?? (id.startsWith('/') ? lastSegment(id) : id))

const hour = 60 * 60 * 1000

/** The Agents tab's Done section shows sessions active within this window. */
export const handledWindow = 24 * hour

/**
 * The Agents tab's sections below the needs-me list, docked at the foot of its sidebar, one open
 * at a time, top to bottom.
 */
export const agentsSections = ['working', 'snoozed', 'handled'] as const

export type AgentsSection = (typeof agentsSections)[number]

/** The Agents tab's sidebar: the needs-me list, then its docked sections. */
export type AgentsList = {
  readonly needsYou: ReadonlyArray<BoardRow>
  readonly sections: Readonly<Record<AgentsSection, ReadonlyArray<BoardRow>>>
  /** Handled sessions older than `handledWindow` (not listed): "N more → Projects". */
  readonly olderHandled: number
}

const newestFirst = (left: BoardRow, right: BoardRow) => right.row.activeAt - left.row.activeAt

const allRows = (live: LiveVltra) => Array.from(live.rows.values(), row => boardRow(live, row))

const projectRows = (live: LiveVltra, project: string | undefined) =>
  allRows(live).filter(item => project === undefined || projectKey(live, item.row) === project)

/**
 * The header's counts (`countRows`) over the sessions of `project` (a `projectKey`), or all: the
 * phone's state block on Agents, which says what the filtered list under it holds.
 */
export const projectCounts = (
  live: LiveVltra,
  now: number,
  project: string | undefined
): VltraCounts =>
  countRows(
    projectRows(live, project).map(item => item.row),
    now
  )

/** The sessions that need me: the Agents tab's list. */
export type NeedsMe = {
  readonly blocked: ReadonlyArray<BoardRow>
  readonly finished: ReadonlyArray<BoardRow>
}

const needsMeOf = (rows: ReadonlyArray<BoardRow>, now: number): NeedsMe => ({
  blocked: rows.filter(item => item.row.state === 'blocked').toSorted(newestFirst),
  finished: rows
    .filter(item => item.row.state === 'finished' && !isSnoozed(item.row, now))
    .toSorted(newestFirst)
})

/**
 * The needs-me sessions as of `now`, narrowed to `project` (a `projectKey`) when given: blocked,
 * newest wait first (a blocked run stopped moving when it asked, so its `activeAt` is when the
 * wait began); finished but not snoozed, newest first.
 */
export const buildNeedsMe = (live: LiveVltra, project: string | undefined, now: number): NeedsMe =>
  needsMeOf(projectRows(live, project), now)

/** Needs-me order (the Agents tab's list): blocked, then finished. */
export const needsMeOrder = (needsMe: NeedsMe): ReadonlyArray<BoardRow> => [
  ...needsMe.blocked,
  ...needsMe.finished
]

/** The Agents tab's list, narrowed to `project` when given: every session that needs me. */
export const needsYouList = (
  live: LiveVltra,
  now: number,
  project?: string
): ReadonlyArray<BoardRow> => needsMeOrder(buildNeedsMe(live, project, now))

const snoozedOf = (rows: ReadonlyArray<BoardRow>, now: number) =>
  rows
    .filter(item => isSnoozed(item.row, now))
    .toSorted((left, right) => (left.row.snoozedUntil ?? 0) - (right.row.snoozedUntil ?? 0))

/** The sessions snoozed as of `now` (the Snoozed section), the soonest back first. */
export const snoozedList = (
  live: LiveVltra,
  now: number,
  project?: string
): ReadonlyArray<BoardRow> => snoozedOf(projectRows(live, project), now)

/**
 * The session the Agents tab opens once `id` is handled, from `list` (the needs-me order as it
 * was before handling): the one after it, else the one before it (it was last); the first when
 * `id` was not listed (opened from elsewhere). Undefined when nothing else is left.
 */
export const nextNeedsMe = (list: ReadonlyArray<BoardRow>, id: string): BoardRow | undefined => {
  const index = list.findIndex(item => item.row.id === id)

  if (index < 0) return list[0]

  return list[index + 1] ?? list[index - 1]
}

/**
 * The Agents tab's sidebar as of `now`, narrowed to `project` (a `projectKey`) when given:
 * - needs you: `buildNeedsMe` in `needsMeOrder` (blocked, then finished, newest first);
 * - working: stuck first (quiet, so they would sink), then by latest activity (`activeAt`, the
 *   age each row shows), newest first;
 * - snoozed: `snoozedList`'s order, the soonest back first;
 * - handled: active within `handledWindow`, newest first; the rest only counted.
 */
export const buildAgentsList = (
  live: LiveVltra,
  now: number,
  project: string | undefined
): AgentsList => {
  const rows = projectRows(live, project)
  const inState = (state: VltraState) => rows.filter(item => item.row.state === state)
  const handled = inState('handled')
  const recent = handled.filter(item => now - item.row.activeAt <= handledWindow)

  return {
    needsYou: needsMeOrder(needsMeOf(rows, now)),
    sections: {
      working: inState('working').toSorted(
        (left, right) =>
          Number(isStuck(right.row, now)) - Number(isStuck(left.row, now)) ||
          right.row.activeAt - left.row.activeAt
      ),
      snoozed: snoozedOf(rows, now),
      handled: recent.toSorted(newestFirst)
    },
    olderHandled: handled.length - recent.length
  }
}

const latest = (rows: ReadonlyArray<BoardRow>) =>
  Math.max(0, ...rows.map(item => item.row.activeAt))

const groupBy = <A>(values: ReadonlyArray<A>, key: (value: A) => string) => {
  const groups = new Map<string, Array<A>>()

  for (const value of values) {
    const group = groups.get(key(value))

    if (group === undefined) groups.set(key(value), [value])
    else group.push(value)
  }

  return groups
}

/** A project's sessions: every root session filed under one `projectKey`. */
export type SessionProject = {
  /** The project's id, or `otherProjectID`; `?project=` takes it. */
  readonly id: string
  readonly name: string
  /** "Other": every session outside a repository, each shown by its directory. */
  readonly other: boolean
  /** Its root sessions, newest first (every state, no time limit). */
  readonly rows: ReadonlyArray<BoardRow>
  /** Its sessions' latest activity (`activeAt`). */
  readonly latest: number
}

/**
 * Every project with sessions (the project filter's choices; Projects adds the launcher's
 * repositories), by latest activity, "Other" last.
 */
export const sessionProjects = (live: LiveVltra): ReadonlyArray<SessionProject> =>
  Array.from(
    groupBy(allRows(live), item => projectKey(live, item.row)),
    ([id, rows]): SessionProject => ({
      id,
      name:
        id === otherProjectID ? 'Other' : (live.projects.get(id)?.name ?? rows[0]?.project ?? id),
      other: id === otherProjectID,
      rows: rows.toSorted(newestFirst),
      latest: latest(rows)
    })
  ).toSorted(
    (left, right) =>
      Number(left.other) - Number(right.other) ||
      right.latest - left.latest ||
      left.name.localeCompare(right.name)
  )

/**
 * The launches to show: setting up (no session yet) or failed. A ready launch is its session now,
 * listed like any other (the registry keeps it a while so the page can open it).
 */
export const pendingLaunches = (launches: ReadonlyArray<Launch>): ReadonlyArray<Launch> =>
  launches.filter(launch => launch.status !== 'ready')
