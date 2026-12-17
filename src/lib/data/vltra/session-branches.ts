import { Effect, Option } from 'effect'
import { isWithin } from '@/domain/Checkouts'
import type { LeftoverBranch, RepoCheckout, VltraRow, VltraSnapshot } from '@/domain/Vltra'
import { snapshotRows } from '@/lib/data/vltra/snapshot'
import { Repos } from '@/lib/services/repos/service'
import type { BranchHistory } from '@/lib/services/repos/service'

type Session = Pick<VltraRow, 'directory' | 'created' | 'state' | 'idle' | 'projectID'>

/** Snoozed and unhandled answers are both finished. Only running or blocked children need us. */
const unfinished = (snapshot: VltraSnapshot) =>
  snapshotRows(snapshot).flatMap((row): ReadonlyArray<Session> =>
    row.state === 'handled'
      ? []
      : [
          row,
          ...row.children.filter(child => child.state === 'working' || child.state === 'blocked')
        ]
  )

/**
 * OpenCode records a directory, not a branch. Walk its HEAD switches backwards: the branch left
 * at each switch was in use back to the preceding switch. Include both ends of a switch during a
 * session (Git rounds down to seconds), but not later, unrelated work in the same checkout.
 */
const protect = (names: Set<string>, history: BranchHistory, session: Session) => {
  if (history.original !== undefined) names.add(history.original)

  const end = session.state === 'finished' ? (session.idle ?? Infinity) : Infinity

  for (const [index, { at, from, to }] of history.switches.entries()) {
    if (at + 1000 <= session.created) break

    if (at <= end) names.add(to)

    if ((history.switches[index + 1]?.at ?? 0) <= end) names.add(from)
  }
}

/** A reopened session may have lost its checkout. Keep matching worktree names in its project. */
const matchesFolder = (repo: RepoCheckout, directory: string, branch: string) => {
  // @magoz/worktree's branchPathSlug, and OpenCode's `--` encoding.
  const slug = branch
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '')

  return (
    isWithin(directory, `${repo.directory}-${slug}`) ||
    (directory.includes('/opencode/worktree/') &&
      directory.split('/').includes(branch.replaceAll('/', '--')))
  )
}

/** None means we cannot establish which branches are safe. Read only occupied checkouts. */
export const sessionBranches = (
  repo: RepoCheckout,
  snapshot: VltraSnapshot,
  leftovers: ReadonlyArray<LeftoverBranch>
) =>
  Effect.gen(function* () {
    if (snapshot.connection.status !== 'connected') return Option.none<ReadonlySet<string>>()

    const repos = yield* Repos
    const names = new Set<string>()
    const places = [repo, ...repo.worktrees].sort((a, b) => b.directory.length - a.directory.length)
    const sessions = unfinished(snapshot)

    const byPlace = Map.groupBy(sessions, row =>
      places.find(place => isWithin(row.directory, place.directory))
    )

    const project = snapshot.projects.find(item => item.directory === repo.directory)

    for (const [place, rows] of byPlace) {
      if (place !== repo) {
        for (const row of rows) {
          if (place === undefined && row.projectID !== project?.id) continue

          for (const { name } of leftovers) {
            if (matchesFolder(repo, row.directory, name)) names.add(name)
          }
        }
      }

      if (place === undefined) continue

      if (place.branch !== undefined) names.add(place.branch)

      const history = yield* repos.branchHistory(place.directory)

      if (Option.isNone(history)) return Option.none<ReadonlySet<string>>()

      for (const row of rows) protect(names, history.value, row)
    }

    return Option.some<ReadonlySet<string>>(names)
  })
