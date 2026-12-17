import { Effect, Layer, Option, Ref } from 'effect'
import type { PullRequest, RepoCheckout } from '@/domain/Vltra'
import { BranchDeleteError, GitFetchError, Repos } from '@/lib/services/repos/service'
import type { BranchHistory, CheckoutInfo, RepoBranches } from '@/lib/services/repos/service'

export type FakeRepos = {
  readonly layer: Layer.Layer<Repos>
  readonly setRepos: (repos: ReadonlyArray<RepoCheckout>) => Effect.Effect<void>
  readonly setHistory: (directory: string, value: BranchHistory | undefined) => Effect.Effect<void>
  readonly setFolders: (folders: ReadonlyArray<string>) => Effect.Effect<void>
  readonly setPullRequest: (repo: string, branch: string, pr: PullRequest) => Effect.Effect<void>
  /** The `extra` directories of every `list` call. */
  readonly listed: Effect.Effect<ReadonlyArray<ReadonlyArray<string>>>
  /** What `branches` answers for a primary checkout (none: no origin there). */
  readonly setBranches: (primary: string, branches: RepoBranches | undefined) => Effect.Effect<void>
  /** Every `fetchOrigin` fails with this message from now on (none: they succeed again). */
  readonly setFetchFailure: (message: string | undefined) => Effect.Effect<void>
  /** Every `branches` call, in order. */
  readonly branchReads: Effect.Effect<
    ReadonlyArray<{ readonly primary: string; readonly fresh: boolean }>
  >
  /** Every `deleteBranch` fails with this git message from now on (none: as git would). */
  readonly setDeleteFailure: (message: string | undefined) => Effect.Effect<void>
  /** The primaries fetched, in order (failed fetches too). */
  readonly fetched: Effect.Effect<ReadonlyArray<string>>
  /** The branches deleted, in order. */
  readonly deleted: Effect.Effect<
    ReadonlyArray<{ readonly primary: string; readonly name: string }>
  >
}

const prKey = (repo: string, branch: string) => `${repo}\0${branch}`

/** What `inspect` says about a directory of `repos`: a primary on `main`, or a worktree. */
const inspectIn = (repos: ReadonlyArray<RepoCheckout>, directory: string) => {
  for (const repo of repos) {
    if (repo.directory === directory) {
      const info: CheckoutInfo = {
        directory,
        primary: directory,
        linked: false,
        branch: 'main',
        owner: 'other'
      }

      return Option.some(info)
    }

    const worktree = repo.worktrees.find(item => item.directory === directory)

    if (worktree !== undefined) {
      const info: CheckoutInfo = {
        directory,
        primary: repo.directory,
        linked: true,
        branch: worktree.branch,
        owner: worktree.owner
      }

      return Option.some(info)
    }
  }

  return Option.none<CheckoutInfo>()
}

/**
 * In-memory repositories: `list` returns them (ignoring roots and extras, which it records),
 * `folders` the plain folders set, `inspect` knows their checkouts, `pullRequest` answers what was
 * set (else `none`), `branches` the branches set per primary (narrowed to `names`), `fetchOrigin`
 * succeeds unless told otherwise, `deleteBranch` drops a leftover (a checked-out or unknown
 * branch is refused, as git would; or every one, when told). Touches nothing.
 */
export const makeFakeRepos = (
  initial: ReadonlyArray<RepoCheckout> = [],
  initialFolders: ReadonlyArray<string> = []
) =>
  Effect.gen(function* () {
    const repos = yield* Ref.make(initial)
    const histories = yield* Ref.make<ReadonlyMap<string, Option.Option<BranchHistory>>>(new Map())
    const folders = yield* Ref.make(initialFolders)
    const prs = yield* Ref.make<ReadonlyMap<string, PullRequest>>(new Map())
    const listed = yield* Ref.make<ReadonlyArray<ReadonlyArray<string>>>([])
    const branchState = yield* Ref.make<ReadonlyMap<string, RepoBranches>>(new Map())
    const fetchFailure = yield* Ref.make(Option.none<string>())
    const deleteFailure = yield* Ref.make(Option.none<string>())

    const branchReads = yield* Ref.make<
      ReadonlyArray<{ readonly primary: string; readonly fresh: boolean }>
    >([])

    const fetched = yield* Ref.make<ReadonlyArray<string>>([])

    const deleted = yield* Ref.make<
      ReadonlyArray<{ readonly primary: string; readonly name: string }>
    >([])

    const layer = Layer.succeed(Repos, {
      list: extra =>
        Effect.andThen(
          Ref.update(listed, calls => [...calls, Array.from(extra)]),
          Ref.get(repos)
        ),
      folders: Ref.get(folders),
      checkout: primary =>
        Effect.map(Ref.get(repos), list =>
          Option.fromNullishOr(list.find(repo => repo.directory === primary))
        ),
      branchHistory: directory =>
        Effect.map(Ref.get(histories), map => map.get(directory) ?? Option.some({ switches: [] })),
      inspect: directory => Effect.map(Ref.get(repos), list => inspectIn(list, directory)),
      pullRequest: ({ repo, branch }) =>
        Effect.map(Ref.get(prs), map => map.get(prKey(repo, branch)) ?? { state: 'none' }),
      branches: ({ primary, fresh, names }) =>
        Effect.gen(function* () {
          yield* Ref.update(branchReads, reads => [...reads, { primary, fresh }])

          const known = (yield* Ref.get(branchState)).get(primary)

          if (known === undefined) return Option.none<RepoBranches>()

          const narrowed: RepoBranches = {
            ...known,
            leftovers: known.leftovers.filter(
              branch => names === undefined || names.includes(branch.name)
            )
          }

          return Option.some(narrowed)
        }),
      fetchOrigin: primary =>
        Effect.gen(function* () {
          yield* Ref.update(fetched, list => [...list, primary])

          const failure = yield* Ref.get(fetchFailure)

          if (Option.isSome(failure)) {
            return yield* new GitFetchError({ directory: primary, message: failure.value })
          }
        }),
      deleteBranch: ({ primary, name }) =>
        Effect.gen(function* () {
          const failure = yield* Ref.get(deleteFailure)

          if (Option.isSome(failure)) {
            return yield* new BranchDeleteError({
              directory: primary,
              branch: name,
              message: failure.value
            })
          }

          const known = (yield* Ref.get(branchState)).get(primary)
          const where = known?.checkedOut.get(name)

          if (known === undefined || where !== undefined) {
            return yield* new BranchDeleteError({
              directory: primary,
              branch: name,
              message:
                where === undefined
                  ? `branch '${name}' not found`
                  : `cannot delete branch '${name}' used by worktree at '${where}'`
            })
          }

          if (!known.leftovers.some(branch => branch.name === name)) {
            return yield* new BranchDeleteError({
              directory: primary,
              branch: name,
              message: `branch '${name}' not found`
            })
          }

          yield* Ref.update(deleted, list => [...list, { primary, name }])
          yield* Ref.update(branchState, map =>
            new Map(map).set(primary, {
              ...known,
              leftovers: known.leftovers.filter(branch => branch.name !== name)
            })
          )
        })
    })

    const fake: FakeRepos = {
      layer,
      setRepos: value => Ref.set(repos, value),
      setHistory: (directory, value) =>
        Ref.update(histories, map => new Map(map).set(directory, Option.fromNullishOr(value))),
      setFolders: value => Ref.set(folders, value),
      setPullRequest: (repo, branch, pr) =>
        Ref.update(prs, map => new Map(map).set(prKey(repo, branch), pr)),
      listed: Ref.get(listed),
      setBranches: (primary, value) =>
        Ref.update(branchState, map => {
          const next = new Map(map)

          if (value === undefined) next.delete(primary)
          else next.set(primary, value)

          return next
        }),
      setFetchFailure: message => Ref.set(fetchFailure, Option.fromNullishOr(message)),
      setDeleteFailure: message => Ref.set(deleteFailure, Option.fromNullishOr(message)),
      branchReads: Ref.get(branchReads),
      fetched: Ref.get(fetched),
      deleted: Ref.get(deleted)
    }

    return fake
  })
