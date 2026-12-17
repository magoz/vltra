import path from 'node:path'
import { Option, Schema } from 'effect'
import type { PullRequest, WorktreeOwner } from '@/domain/Vltra'
import type { BranchHistory } from './service'

// Pure readers for what git, gh and the dotfiles plugin write. Everything shaped by them stops
// here.

/** One record of `git worktree list --porcelain -z`. */
export type ListedWorktree = {
  readonly directory: string
  /** Short branch name; undefined when detached. */
  readonly branch: string | undefined
  readonly bare: boolean
  readonly prunable: boolean
}

const branchPrefix = 'refs/heads/'

/**
 * Parses `git worktree list --porcelain -z`: NUL-terminated attribute lines, records separated by
 * an empty line. The first record is the primary checkout.
 */
export const parseWorktreeList = (output: string): ReadonlyArray<ListedWorktree> =>
  output
    .split('\0\0')
    .map(record => record.split('\0').filter(line => line !== ''))
    .flatMap((lines): ReadonlyArray<ListedWorktree> => {
      const directory = lines.find(line => line.startsWith('worktree '))?.slice('worktree '.length)

      if (directory === undefined || directory === '') return []

      const ref = lines.find(line => line.startsWith('branch '))?.slice('branch '.length)

      return [
        {
          directory,
          branch:
            ref === undefined
              ? undefined
              : ref.startsWith(branchPrefix)
                ? ref.slice(branchPrefix.length)
                : ref,
          bare: lines.includes('bare'),
          prunable: lines.some(line => line === 'prunable' || line.startsWith('prunable '))
        }
      ]
    })

/**
 * The private git dir named by a linked worktree's `.git` file (`gitdir: <path>`, relative to the
 * worktree when not absolute).
 */
export const gitDirOf = (worktree: string, dotGit: string): Option.Option<string> => {
  const line = dotGit
    .split('\n')
    .map(text => text.trim())
    .find(text => text.startsWith('gitdir:'))

  const target = line?.slice('gitdir:'.length).trim()

  if (target === undefined || target === '') return Option.none()

  return Option.some(path.resolve(worktree, target))
}

/** The dotfiles plugin's ownership marker file, in a worktree's private git dir. */
export const markerFile = 'dotfiles-worktree'

const Marker = Schema.fromJsonString(
  Schema.Struct({ strategy: Schema.Literal('dotfiles'), branch: Schema.String })
)

const decodeMarker = Schema.decodeUnknownOption(Marker)

const markerBranch = (marker: Option.Option<string>) =>
  Option.map(Option.flatMap(marker, decodeMarker), value => value.branch)

/**
 * Who owns a linked worktree, from its marker's text (if any): `dotfiles` only when the marker is
 * the plugin's and names the worktree's current branch.
 */
export const markerOwner = (
  marker: Option.Option<string>,
  branch: string | undefined
): WorktreeOwner =>
  branch !== undefined && Option.contains(markerBranch(marker), branch) ? 'dotfiles' : 'other'

/** `%gD` with `--date=unix` gives the time HEAD moved, independent of the commit's date. */
export const parseBranchHistory = (
  output: string,
  marker: Option.Option<string>
): Option.Option<BranchHistory> => {
  if (output.trim() === '') return Option.none()

  const switches: Array<BranchHistory['switches'][number]> = []

  for (const line of output.split('\n')) {
    if (!line.includes('\tcheckout: moving from ')) continue

    const match = /^HEAD@\{(\d+)\}\tcheckout: moving from (\S+) to (\S+)$/.exec(line)

    if (!match?.[1] || !match[2] || !match[3]) return Option.none()

    switches.push({ at: Number(match[1]) * 1000, from: match[2], to: match[3] })
  }

  const original = markerBranch(marker)

  return Option.some(
    Option.isSome(original) ? { original: original.value, switches } : { switches }
  )
}

const PullRequestList = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      number: Schema.Number,
      state: Schema.Literals(['OPEN', 'CLOSED', 'MERGED']),
      url: Schema.String,
      closingIssuesReferences: Schema.optional(
        Schema.Array(Schema.Struct({ number: Schema.Number, url: Schema.String }))
      )
    })
  )
)

const decodePullRequests = Schema.decodeUnknownOption(PullRequestList)

const prStates = { OPEN: 'open', CLOSED: 'closed', MERGED: 'merged' } as const

export const unknownPullRequest: PullRequest = { state: 'unknown' }

/**
 * `gh pr list --head <branch> --state all --json number,state,url,closingIssuesReferences --limit 1`:
 * the newest PR with the issues it closes, `none` for an empty list, `unknown` for anything
 * unreadable.
 */
export const parsePullRequests = (output: string): PullRequest =>
  Option.match(decodePullRequests(output), {
    onNone: () => unknownPullRequest,
    onSome: (list): PullRequest => {
      const latest = list[0]

      if (latest === undefined) return { state: 'none' }

      const pr: PullRequest = {
        state: prStates[latest.state],
        number: latest.number,
        url: latest.url
      }

      const issues = (latest.closingIssuesReferences ?? []).map(issue => ({
        number: issue.number,
        url: issue.url
      }))

      return issues.length === 0 ? pr : { ...pr, issues }
    }
  })

/**
 * The launcher roots: `VLTRA_LAUNCHER_ROOTS` (a `:`-separated path list, `~` for the home
 * directory), else `~/dev/repos` (whose children are the repositories).
 */
export const launcherRoots = (configured: Option.Option<string>, home: string) =>
  Option.match(configured, {
    onNone: () => ['~/dev/repos'],
    onSome: list => list.split(path.delimiter)
  })
    .map(entry => entry.trim())
    .filter(entry => entry !== '')
    .map(entry =>
      entry === '~' ? home : entry.startsWith('~/') ? path.join(home, entry.slice(2)) : entry
    )
    .filter(entry => path.isAbsolute(entry))

/** One local branch as `git for-each-ref` lists it (`refsFormat`). */
export type HeadRef = {
  readonly name: string
  readonly tip: string
  /** Its tip's subject and committer time (epoch ms). */
  readonly subject: string
  readonly committedAt: number
  /** The worktree (the primary too) that has it checked out; none when no checkout uses it. */
  readonly worktree: string | undefined
}

/** A repository's local branches and origin's remote-tracking refs. */
export type RefsListing = {
  readonly heads: ReadonlyArray<HeadRef>
  /** origin's branches as full ref names (`refs/remotes/origin/main`), `origin/HEAD` left out. */
  readonly origin: ReadonlyArray<string>
  /** The branch `origin/HEAD` points at (origin's default), if it is set. */
  readonly originHead: string | undefined
}

/**
 * `git for-each-ref --format=<refsFormat> refs/heads refs/remotes/origin`: NUL-separated fields,
 * one ref a line. Subjects are one line and ref names hold neither NUL nor newline.
 */
export const refsFormat =
  '%(refname)%00%(objectname)%00%(symref)%00%(worktreepath)%00%(committerdate:unix)%00%(subject)'

const headPrefix = 'refs/heads/'

const originPrefix = 'refs/remotes/origin/'

const originHeadRef = `${originPrefix}HEAD`

/** Parses `refsFormat` lines; lines of another shape are skipped. */
export const parseRefs = (output: string): RefsListing => {
  const heads: Array<HeadRef> = []
  const origin: Array<string> = []
  let originHead: string | undefined

  for (const line of output.split('\n')) {
    const [ref, tip, symref, worktree, time, ...subject] = line.split('\0')

    if (ref === undefined || tip === undefined || time === undefined) continue

    if (ref === originHeadRef) {
      if (symref?.startsWith(originPrefix) === true) originHead = symref.slice(originPrefix.length)
    } else if (ref.startsWith(originPrefix)) {
      origin.push(ref)
    } else if (ref.startsWith(headPrefix)) {
      heads.push({
        name: ref.slice(headPrefix.length),
        tip,
        subject: subject.join(' '),
        committedAt: Number(time) * 1000,
        worktree: worktree === undefined || worktree === '' ? undefined : worktree
      })
    }
  }

  return { heads, origin, originHead }
}

/** The repository's default branch: origin's (`origin/HEAD`), else a local `main` or `master`. */
export const defaultBranchOf = (refs: RefsListing): string | undefined => {
  if (refs.originHead !== undefined) return refs.originHead

  const names = new Set(refs.heads.map(head => head.name))

  return ['main', 'master'].find(name => names.has(name))
}

/**
 * What retiring worktrees leaves behind: local branches no checkout uses (the primary's branch
 * and every worktree's are checked out), the default branch left out.
 */
export const leftoverHeads = (
  refs: RefsListing,
  defaultBranch: string | undefined
): ReadonlyArray<HeadRef> =>
  refs.heads.filter(head => head.worktree === undefined && head.name !== defaultBranch)

const PrHeadList = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ headRefName: Schema.String, headRefOid: Schema.String }))
)

const decodePrHeads = Schema.decodeUnknownOption(PrHeadList)

/**
 * `gh pr list --state all --limit 1000 --json headRefName,headRefOid`: each head branch name's PR
 * head commits (a name can have had several PRs); none when unreadable.
 */
export const parsePrHeads = (
  output: string
): Option.Option<ReadonlyMap<string, ReadonlyArray<string>>> =>
  Option.map(decodePrHeads(output), list => {
    const heads = new Map<string, ReadonlyArray<string>>()

    for (const pr of list)
      heads.set(pr.headRefName, [...(heads.get(pr.headRefName) ?? []), pr.headRefOid])

    return heads
  })

/** `true` / `false` once known; `unknown` while (or because) GitHub's PR heads cannot be read. */
export type OnGitHub = boolean | 'unknown'

/**
 * The PR heads git must compare a branch's tip with (is the tip their ancestor?): those that are
 * not the tip itself.
 */
export const ancestryChecks = (
  tip: string,
  prHeads: ReadonlyArray<string>
): ReadonlyArray<string> => Array.from(new Set(prHeads.filter(head => head !== tip)))

/**
 * Whether a local branch's commits are safe on GitHub, so deleting it loses nothing: its tip is
 * in a branch origin has now (`inOrigin`), or it is the head of one of the branch's PRs or an
 * ancestor of one (`ancestorOf`: the PR heads git says contain it). GitHub keeps a PR's commits
 * after its branch is deleted, whatever the PR's state. `prHeads` none: not known yet.
 */
export const onGitHub = (input: {
  readonly tip: string
  readonly inOrigin: boolean
  readonly prHeads: Option.Option<ReadonlyArray<string>>
  readonly ancestorOf: ReadonlyArray<string>
}): OnGitHub => {
  if (input.inOrigin) return true

  if (Option.isNone(input.prHeads)) return 'unknown'

  return input.prHeads.value.includes(input.tip) || input.ancestorOf.length > 0
}

/**
 * git's reason, user-safe: its first `error:` / `fatal:` line (else its last line) without the
 * prefix, printable ASCII up to 200 characters, never a URL (remotes can carry credentials); else
 * `fallback`. The lines after the first say less ("Please make sure you have the correct access
 * rights").
 */
export const gitReason = (stderr: string, fallback: string): string => {
  const lines = stderr
    .split('\n')
    .map(text => text.trim())
    .filter(text => text !== '')

  const line = lines.find(text => /^(?:error|fatal): /.test(text)) ?? lines.at(-1) ?? ''
  const reason = /^(?:(?:error|fatal): )?([ -~]{1,200})$/.exec(line)?.[1]

  return reason === undefined || reason.includes('://') ? fallback : reason
}
