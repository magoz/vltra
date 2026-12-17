import path from 'node:path'
import { Effect, Option } from 'effect'
import { NotACheckoutError } from '@/lib/data/vltra/errors'
import { sessionBranches } from '@/lib/data/vltra/session-branches'
import { VltraStore } from '@/lib/data/vltra/store'
import type { BranchToDelete, DeleteBranchesInput } from '@/domain/ProjectRpcs'
import type { BranchDeletions, BranchOutcome, LeftoverBranch, VltraSnapshot } from '@/domain/Vltra'
import { Repos } from '@/lib/services/repos/service'
import type { RepoBranches } from '@/lib/services/repos/service'

// Branch clean-up (DESIGN.md "Launcher and worktrees" → Branches): retiring a worktree used to
// keep its branch, so repositories piled up branches no checkout uses. A branch whose commits
// GitHub has (an origin branch contains its tip, or a PR for it has its tip as head or after it)
// goes with Retire and Clean up; one only on this machine goes only from its own confirmation,
// and only while its tip is the one shown. Everything is decided here, on the server, from git
// and GitHub as they are now (after `git fetch --prune`), never from the list the page showed.

/** `3 commits only on this machine`: why an only-local branch is kept. */
export const onlyHereText = (branch: LeftoverBranch): string =>
  branch.unique === undefined
    ? 'its commits are only on this machine'
    : `${branch.unique} ${branch.unique === 1 ? 'commit' : 'commits'} only on this machine`

/** Why a branch stays: it no longer exists, or a reason to show. */
export type Refusal = { readonly kind: 'gone' } | { readonly kind: 'kept'; readonly reason: string }

const kept = (reason: string): Option.Option<Refusal> => Option.some({ kind: 'kept', reason })

/**
 * Why a branch must not be deleted now, if it must not: it is gone, the default branch, checked
 * out somewhere; asked as on GitHub, origin could not be fetched (`fetchFailure`: its stale refs
 * could vouch for commits GitHub no longer has) or GitHub does not have its commits (or could not
 * be asked); asked as only here, its tip moved since the confirmation showed it.
 */
export const deletionRefusal = (
  request: BranchToDelete,
  facts: RepoBranches,
  fetchFailure: Option.Option<string>
): Option.Option<Refusal> => {
  if (request.name === facts.defaultBranch) return kept('it is the default branch')

  const where = facts.checkedOut.get(request.name)

  if (where !== undefined) return kept(`checked out in ${path.basename(where)}`)

  const branch = facts.leftovers.find(item => item.name === request.name)

  if (branch === undefined) return Option.some({ kind: 'gone' })

  if (request.kind === 'local') {
    return branch.tip === request.tip ? Option.none() : kept('it changed since')
  }

  if (Option.isSome(fetchFailure)) {
    return kept(`could not fetch origin to check GitHub (${fetchFailure.value})`)
  }

  switch (branch.onGitHub) {
    case true:
      return Option.none()
    case false:
      return kept(onlyHereText(branch))
    case 'unknown':
      return kept('could not read its pull requests on GitHub')
  }
}

/** A branch's fate: an outcome, or gone before Vltra got to it. */
type Settled = BranchOutcome | { readonly name: string; readonly outcome: 'gone' }

/** The outcome to report for a settled branch the caller asked to delete. */
const reported = (settled: Settled): BranchOutcome =>
  settled.outcome === 'gone'
    ? { name: settled.name, outcome: 'kept', reason: 'it no longer exists' }
    : settled

/** The fetch's failure message, if it failed (it never fails the caller). */
const fetchOrigin = (primary: string) =>
  Effect.flatMap(Repos, repos => repos.fetchOrigin(primary)).pipe(
    Effect.as(Option.none<string>()),
    Effect.catchTag('GitFetchError', error => Effect.succeed(Option.some(error.message)))
  )

/** Deletes one branch `deletionRefusal` allows, else keeps it with why. Never fails. */
const settle = (
  primary: string,
  request: BranchToDelete,
  facts: RepoBranches,
  fetchFailure: Option.Option<string>,
  protectedNames: Effect.Effect<Option.Option<ReadonlySet<string>>, never, Repos>
) =>
  Effect.gen(function* () {
    const refusal = deletionRefusal(request, facts, fetchFailure)

    if (Option.isSome(refusal)) {
      const stays: Settled =
        refusal.value.kind === 'gone'
          ? { name: request.name, outcome: 'gone' }
          : { name: request.name, outcome: 'kept', reason: refusal.value.reason }

      return stays
    }

    const names = yield* protectedNames

    if (Option.isNone(names) || names.value.has(request.name)) {
      const stays: Settled = {
        name: request.name,
        outcome: 'kept',
        reason: Option.isNone(names) ? 'could not check session branches' : 'used by a session'
      }

      return stays
    }

    return yield* Effect.flatMap(Repos, repos =>
      repos.deleteBranch({ primary, name: request.name })
    ).pipe(
      Effect.as<Settled>({ name: request.name, outcome: 'deleted' }),
      Effect.catchTag('BranchDeleteError', error =>
        Effect.succeed<Settled>({
          name: request.name,
          outcome: 'kept',
          reason: error.message
        })
      )
    )
  })

/**
 * Settles `requests` in the repository whose primary checkout is `primary`: origin fetched first
 * when any is asked as on GitHub, then the branches read once (GitHub's PR heads read now), then
 * each deleted or kept, one after another. Never fails.
 */
const sweep = (primary: string, requests: ReadonlyArray<BranchToDelete>) =>
  Effect.gen(function* () {
    const repos = yield* Repos
    const checksGitHub = requests.some(request => request.kind === 'github')
    const fetchFailure = checksGitHub ? yield* fetchOrigin(primary) : Option.none<string>()

    const facts = yield* repos.branches({
      primary,
      fresh: checksGitHub && Option.isNone(fetchFailure),
      names: requests.map(request => request.name)
    })

    if (Option.isNone(facts)) {
      return requests.map((request): Settled => ({
        name: request.name,
        outcome: 'kept',
        reason: 'no origin remote to compare with'
      }))
    }

    // Recheck after the fetch, including sessions that started since the review opened. Share
    // Git reads only within this sequential sweep and while the watcher's snapshot is unchanged.
    const store = yield* VltraStore
    let checked: { snapshot: VltraSnapshot; names: Option.Option<ReadonlySet<string>> } | undefined

    const protectedNames = Effect.gen(function* () {
      const snapshot = yield* store.snapshot

      if (checked?.snapshot === snapshot) return checked.names

      const repo = yield* repos.checkout(primary)

      const names = Option.isNone(repo)
        ? Option.none<ReadonlySet<string>>()
        : yield* sessionBranches(repo.value, snapshot, facts.value.leftovers)

      checked = { snapshot, names }

      return names
    })

    return yield* Effect.forEach(requests, request =>
      settle(primary, request, facts.value, fetchFailure, protectedNames)
    )
  })

/**
 * Delete local branches of one repository (Clean up's old branches and its retired worktrees',
 * the only-local confirmation's), each checked as `deletionRefusal` says. The repository must be
 * a primary checkout on the host. One outcome per branch: refusals are outcomes, not failures.
 */
export const deleteBranches = (input: DeleteBranchesInput) =>
  Effect.gen(function* () {
    const info = yield* Effect.flatMap(Repos, repos => repos.inspect(input.repo))

    if (Option.isNone(info) || info.value.linked) {
      return yield* new NotACheckoutError({ directory: input.repo })
    }

    const deletions: BranchDeletions = {
      branches: (yield* sweep(info.value.primary, input.branches)).map(reported)
    }

    return deletions
  }).pipe(Effect.withSpan('launcher.delete-branches'))

/**
 * A just-retired worktree's branch: deleted when GitHub has its commits (checked now, after a
 * fetch), else kept with why. None when the branch is already gone (nothing to say). Never fails:
 * the worktree is gone either way.
 */
export const branchAfterRetire = (primary: string, branch: string) =>
  Effect.gen(function* () {
    const [settled] = yield* sweep(primary, [{ kind: 'github', name: branch }])

    return settled === undefined || settled.outcome === 'gone'
      ? Option.none<BranchOutcome>()
      : Option.some(settled)
  }).pipe(Effect.withSpan('launcher.retire-branch'))
