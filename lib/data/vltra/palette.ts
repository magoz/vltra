import type { LauncherEntry, LauncherWorktree } from '@/lib/data/vltra/types'

// The launcher palette's rows: repositories and their worktrees, fuzzy-filtered by what was typed;
// and how the phone's launcher folds and marks them. Pure.

const isBoundary = (character: string | undefined) =>
  character === undefined || /[\s/._-]/.test(character)

/** Where `run` starts in `haystack`, each place. */
const runStarts = (run: string, haystack: string): ReadonlyArray<number> => {
  const starts: Array<number> = []

  for (let at = haystack.indexOf(run); at >= 0; at = haystack.indexOf(run, at + 1)) {
    starts.push(at)
  }

  return starts
}

/**
 * The score of `needle` spelled in one run in `haystack` (more at a word start), above any
 * scattered match of it; undefined when it is not there in one run. The greedy walk in
 * `fuzzyScore` takes each character's first place, so without it `fig` ranks `fix/gmail` (two
 * word starts) above `fix/figma`.
 */
const runScore = (needle: string, haystack: string): number | undefined => {
  const run = needle.replaceAll(' ', '')
  const starts = runStarts(run, haystack)

  if (run === '' || starts.length === 0) return undefined

  const wordStart = starts.some(at => isBoundary(haystack[at - 1]))

  return 4 * run.length - 2 + (wordStart ? 2 : 0)
}

/**
 * How well `query` matches `text` as a case-insensitive subsequence; undefined when it does not.
 * Consecutive characters and word starts score higher, and the query spelled in one run highest,
 * so `fl` ranks `vltra` above `afloat` and `fig` ranks `fix/figma` above `fix/gmail`.
 */
export const fuzzyScore = (query: string, text: string): number | undefined => {
  const needle = query.trim().toLowerCase().replace(/\s+/g, ' ')
  const haystack = text.toLowerCase()

  if (needle === '') return 0

  const run = runScore(needle, haystack)

  let score = 0
  let from = 0
  let previous = -2

  for (const character of needle) {
    if (character === ' ') continue

    const index = haystack.indexOf(character, from)

    if (index < 0) return undefined

    score += 1

    if (index === previous + 1) score += 3

    if (isBoundary(haystack[index - 1])) score += 2

    previous = index
    from = index + 1
  }

  // Among equal matches, the shorter text is the closer one.
  return Math.max(score, run ?? 0) - haystack.length / 100
}

export type PaletteItem =
  | { readonly kind: 'repo'; readonly key: string; readonly entry: LauncherEntry }
  | {
      readonly kind: 'worktree'
      readonly key: string
      readonly entry: LauncherEntry
      readonly worktree: LauncherWorktree
    }

const lastSegment = (directory: string) =>
  directory.split('/').findLast(segment => segment !== '') ?? directory

/** A worktree's name in the palette: its branch, else its folder (detached). */
export const worktreeName = (worktree: Pick<LauncherWorktree, 'branch' | 'directory'>) =>
  worktree.branch ?? lastSegment(worktree.directory)

const itemText = (item: PaletteItem) =>
  item.kind === 'repo'
    ? item.entry.name
    : `${item.entry.name} ${worktreeName(item.worktree)} ${lastSegment(item.worktree.directory)}`

/**
 * The palette's rows for `query`: every repository followed by its worktrees, in the launcher's
 * order (most recent agent activity first); with a query, only the matches, best first (ties keep
 * that order).
 */
export const paletteItems = (
  entries: ReadonlyArray<LauncherEntry>,
  query: string
): ReadonlyArray<PaletteItem> => {
  const items = entries.flatMap((entry): ReadonlyArray<PaletteItem> => [
    { kind: 'repo', key: entry.directory, entry },
    ...entry.worktrees.map((worktree): PaletteItem => ({
      kind: 'worktree',
      key: worktree.directory,
      entry,
      worktree
    }))
  ])

  if (query.trim() === '') return items

  return items
    .flatMap((item, index) => {
      const score = fuzzyScore(query, itemText(item))

      return score === undefined ? [] : [{ item, index, score }]
    })
    .toSorted((left, right) => right.score - left.score || left.index - right.index)
    .map(match => match.item)
}

/** Where a row's new session runs: the repository, or `repo · branch` for a worktree. */
export const placeName = (item: PaletteItem) =>
  item.kind === 'repo' ? item.entry.name : `${item.entry.name} · ${worktreeName(item.worktree)}`

export const placeDirectory = (item: PaletteItem) =>
  item.kind === 'repo' ? item.entry.directory : item.worktree.directory

/**
 * The phone dock's `IN` line: `vltra · main` for a repository (its primary checkout's branch),
 * `o-o · feat/x` for a worktree, the name alone for a plain folder or a detached primary.
 */
export const placeTarget = (item: PaletteItem) =>
  item.kind === 'repo' && item.entry.kind === 'repo' && item.entry.branch !== undefined
    ? `${item.entry.name} · ${item.entry.branch}`
    : placeName(item)

/** Root sessions there working or needing you (blocked or finished). */
const isBusy = (worktree: LauncherWorktree) =>
  worktree.sessions.working + worktree.sessions.blocked + worktree.sessions.finished > 0

/**
 * A repository's worktrees as the phone's launcher unfolds them under it: those with sessions
 * working or needing you first, then the rest, each part in the launcher's order (latest agent
 * activity first), so what is going on stays in the first ten.
 */
export const foldedWorktrees = (
  worktrees: ReadonlyArray<LauncherWorktree>
): ReadonlyArray<LauncherWorktree> => [
  ...worktrees.filter(isBusy),
  ...worktrees.filter(worktree => !isBusy(worktree))
]

/**
 * The characters of `text` to mark as matching `query` (the phone's search results): the first
 * run spelling the query (spaces dropped), one starting a word if any, else the fuzzy match's
 * characters as `fuzzyScore` finds them; undefined when `text` does not match.
 */
export const matchedCharacters = (
  query: string,
  text: string
): ReadonlyArray<number> | undefined => {
  const needle = query.toLowerCase().replace(/\s+/g, '')
  const haystack = text.toLowerCase()

  if (needle === '') return []

  const starts = runStarts(needle, haystack)
  const start = starts.find(at => isBoundary(haystack[at - 1])) ?? starts[0]

  if (start !== undefined) return Array.from(needle, (_, offset) => start + offset)

  const found: Array<number> = []
  let from = 0

  for (const character of needle) {
    const index = haystack.indexOf(character, from)

    if (index < 0) return undefined

    found.push(index)
    from = index + 1
  }

  return found
}
