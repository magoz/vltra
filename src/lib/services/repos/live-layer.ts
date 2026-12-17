import path from 'node:path'
import { homedir } from 'node:os'
import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import * as NodePath from '@effect/platform-node/NodePath'
import {
  Clock,
  Config,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Ref,
  Semaphore,
  Stream
} from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import type { LeftoverBranch, RepoCheckout, RepoWorktree } from '@/domain/Vltra'
import {
  ancestryChecks,
  defaultBranchOf,
  gitDirOf,
  gitReason,
  launcherRoots,
  leftoverHeads,
  markerFile,
  markerOwner,
  onGitHub,
  parseBranchHistory,
  parsePrHeads,
  parsePullRequests,
  parseRefs,
  parseWorktreeList,
  refsFormat,
  unknownPullRequest
} from '@/lib/services/repos/git'
import type { HeadRef, RefsListing } from '@/lib/services/repos/git'
import { BranchDeleteError, GitFetchError, Repos } from '@/lib/services/repos/service'
import type { CheckoutInfo, RepoBranches, ReposOperations } from '@/lib/services/repos/service'

export type ReposOptions = {
  /** Launcher roots, absolute: each a repository, a folder of repositories, or a plain folder. */
  readonly roots: ReadonlyArray<string>
  /** Extra environment for `git` and `gh` (tests put a fake `gh` first on `PATH`). */
  readonly env?: Readonly<Record<string, string>>
  /** How long a PR status stays cached. */
  readonly prTtl?: Duration.Input
  /** How long `pullRequest` waits for a lookup that is not cached yet. */
  readonly prWait?: Duration.Input
}

const gitTimeout = Duration.seconds(10)

const ghTimeout = Duration.seconds(15)

/** One `gh pr list` of up to 1000 PRs takes a few seconds on a busy repository. */
const prHeadsTimeout = Duration.seconds(30)

/** `git fetch --prune origin`: long enough for a slow network, short enough for a click. */
const fetchTimeout = Duration.seconds(60)

/** Git runs classifying branches at once, across repositories (containment, ancestry, counts). */
const branchConcurrency = 8

/** Repositories inspected at once (one `git worktree list` each). */
const scanConcurrency = 8

/** `gh` processes at once (each is a GitHub API call). */
const ghConcurrency = 4

/** How long a PR answer is kept after its last refresh, to serve while the next one runs. */
const forgetAfter = 24 * 60 * 60_000

type Output = { readonly stdout: string; readonly stderr: string; readonly exitCode: number }

type PrHeads = Option.Option<ReadonlyMap<string, ReadonlyArray<string>>>

/**
 * A repository's git answers about its branches, valid while its refs are as they were: which
 * local branches origin's branches contain (`refsKey`: the whole `for-each-ref` listing), and the
 * unique commit counts by tip (`remoteKey`: origin's refs and the default branch's tip).
 */
type BranchMemo = {
  readonly refsKey: string
  readonly contained: ReadonlySet<string>
  readonly remoteKey: string
  readonly counts: ReadonlyMap<string, number>
}

const quietEnv = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
  NO_COLOR: '1'
}

export const makeRepos = (options: ReposOptions) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const scope = yield* Effect.scope
    const env = { ...quietEnv, ...options.env }
    const prTtl = Duration.toMillis(Duration.fromInputUnsafe(options.prTtl ?? '5 minutes'))
    const prWait = options.prWait ?? '2500 millis'
    const ghPermits = yield* Semaphore.make(ghConcurrency)

    const branchPermits = yield* Semaphore.make(branchConcurrency)

    /**
     * Runs a command (argv, no shell): its stdout (and stderr when `withStderr`) and exit code;
     * none on failure or timeout.
     */
    const run = (
      command: string,
      args: ReadonlyArray<string>,
      cwd: string,
      timeout: Duration.Duration,
      withStderr = false
    ): Effect.Effect<Option.Option<Output>> =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* ChildProcess.make(command, args, {
            cwd,
            env,
            extendEnv: true,
            stdin: 'ignore',
            stderr: withStderr ? 'pipe' : 'ignore'
          })

          const [stdout, stderr, exitCode] = yield* Effect.all(
            [
              handle.stdout.pipe(Stream.decodeText, Stream.mkString),
              withStderr
                ? handle.stderr.pipe(Stream.decodeText, Stream.mkString)
                : Effect.succeed(''),
              handle.exitCode
            ],
            { concurrency: 3 }
          )

          const output: Output = { stdout, stderr, exitCode }

          return Option.some(output)
        })
      ).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.timeout(timeout),
        Effect.catch(error =>
          Effect.logDebug('Command failed', command, args.join(' '), error.message).pipe(
            Effect.as(Option.none<Output>())
          )
        )
      )

    /** stdout of a successful run; none otherwise. */
    const succeeded = (output: Option.Option<Output>) =>
      Option.flatMap(output, value =>
        value.exitCode === 0 ? Option.some(value.stdout) : Option.none()
      )

    const git = (cwd: string, args: ReadonlyArray<string>) =>
      Effect.map(run('git', args, cwd, gitTimeout), succeeded)

    const option = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<Option.Option<A>> =>
      effect.pipe(
        Effect.map(Option.some),
        Effect.orElseSucceed(() => Option.none<A>())
      )

    const kind = (target: string) =>
      Effect.map(option(fs.stat(target)), info => Option.map(info, value => value.type))

    /** `.git` of a candidate: a directory for a primary checkout, a file for a linked worktree. */
    const dotGitKind = (directory: string) => kind(path.join(directory, '.git'))

    const isPrimary = (directory: string) =>
      Effect.map(dotGitKind(directory), type => Option.contains(type, 'Directory'))

    /** A root: itself when it is a repository (or a linked worktree), else its child folders. */
    const candidates = (root: string) =>
      Effect.gen(function* () {
        if (!Option.contains(yield* kind(root), 'Directory')) return []

        if (Option.isSome(yield* dotGitKind(root))) return [root]

        const children = Option.getOrElse(yield* option(fs.readDirectory(root)), () => [])

        return children
          .filter(child => !child.startsWith('.'))
          .toSorted()
          .map(child => path.join(root, child))
      })

    const worktreeMarker = (directory: string) =>
      Effect.gen(function* () {
        const dotGit = yield* option(fs.readFileString(path.join(directory, '.git')))
        const gitDir = Option.flatMap(dotGit, text => gitDirOf(directory, text))

        return Option.isNone(gitDir)
          ? Option.none<string>()
          : yield* option(fs.readFileString(path.join(gitDir.value, markerFile)))
      })

    const ownerOf = (directory: string, branch: string | undefined) =>
      Effect.map(worktreeMarker(directory), marker => markerOwner(marker, branch))

    const checkout = (directory: string) =>
      Effect.gen(function* () {
        const listed = yield* git(directory, ['worktree', 'list', '--porcelain', '-z'])

        if (Option.isNone(listed)) return Option.none<RepoCheckout>()

        const [primary, ...linked] = parseWorktreeList(listed.value)

        if (primary === undefined) return Option.none<RepoCheckout>()

        const worktrees = yield* Effect.forEach(
          linked.filter(worktree => !worktree.bare && !worktree.prunable),
          worktree =>
            Effect.map(ownerOf(worktree.directory, worktree.branch), (owner): RepoWorktree => ({
              directory: worktree.directory,
              branch: worktree.branch,
              owner
            })),
          { concurrency: 4 }
        )

        const repo: RepoCheckout = {
          name: path.basename(directory),
          directory,
          branch: primary.branch,
          worktrees: worktrees.toSorted((left, right) =>
            left.directory.localeCompare(right.directory)
          )
        }

        return Option.some(repo)
      })

    const list: ReposOperations['list'] = extra =>
      Effect.gen(function* () {
        const found = yield* Effect.forEach(options.roots, candidates, { concurrency: 4 })

        const directories = yield* Effect.forEach(
          [...found.flat(), ...extra],
          candidate =>
            Effect.gen(function* () {
              if (!path.isAbsolute(candidate) || !(yield* isPrimary(candidate))) {
                return Option.none<string>()
              }

              return yield* option(fs.realPath(candidate))
            }),
          { concurrency: scanConcurrency }
        )

        const unique = Array.from(new Set(directories.flatMap(Option.toArray)))

        const repos = yield* Effect.forEach(unique, checkout, { concurrency: scanConcurrency })

        return repos.flatMap(Option.toArray)
      }).pipe(Effect.withSpan('repos.list'))

    /** A directory that is no checkout and holds none (`candidates` would only find folders). */
    const isPlainFolder = (root: string) =>
      Effect.gen(function* () {
        if (!Option.contains(yield* kind(root), 'Directory')) return false

        if (Option.isSome(yield* dotGitKind(root))) return false

        const children = yield* candidates(root)

        const checkouts = yield* Effect.forEach(children, dotGitKind, {
          concurrency: scanConcurrency
        })

        return !checkouts.some(Option.isSome)
      })

    const folders: ReposOperations['folders'] = Effect.gen(function* () {
      const found = yield* Effect.forEach(
        options.roots,
        root =>
          Effect.gen(function* () {
            if (!(yield* isPlainFolder(root))) return Option.none<string>()

            return yield* option(fs.realPath(root))
          }),
        { concurrency: 4 }
      )

      return Array.from(new Set(found.flatMap(Option.toArray)))
    }).pipe(Effect.withSpan('repos.folders'))

    const inspect: ReposOperations['inspect'] = directory =>
      Effect.gen(function* () {
        if (!path.isAbsolute(directory)) return Option.none<CheckoutInfo>()

        const real = yield* option(fs.realPath(directory))

        if (Option.isNone(real)) return Option.none<CheckoutInfo>()

        const parsed = yield* git(real.value, [
          'rev-parse',
          '--path-format=absolute',
          '--show-toplevel',
          '--absolute-git-dir',
          '--git-common-dir'
        ])

        const [top, gitDir, commonDir] = Option.getOrElse(parsed, () => '')
          .split('\n')
          .map(line => line.trim())

        if (top !== real.value || gitDir === undefined || commonDir === undefined) {
          return Option.none<CheckoutInfo>()
        }

        const branch = Option.map(
          yield* git(real.value, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
          text => text.trim()
        )

        const linked = gitDir !== commonDir
        const branchName = Option.getOrUndefined(Option.filter(branch, name => name !== ''))

        const info: CheckoutInfo = {
          directory: real.value,
          primary: path.basename(commonDir) === '.git' ? path.dirname(commonDir) : real.value,
          linked,
          branch: branchName,
          owner: linked ? yield* ownerOf(real.value, branchName) : 'other'
        }

        return Option.some(info)
      })

    /**
     * Answers looked up in the background and kept `prTtl` (GitHub's, through `gh`): a key's
     * latest lookup, and the answer before it (`stale`) while a refresh runs, so an expired answer
     * is served at once instead of waiting `prWait` for the new one and the launcher stays fast
     * every five minutes, not only between refreshes. `fallback` is the answer while the first
     * lookup runs.
     */
    const cachedLookups = <A>(fallback: A) =>
      Effect.gen(function* () {
        type Lookup = {
          readonly startedAt: number
          readonly result: Deferred.Deferred<A>
          readonly stale: Option.Option<A>
        }

        const lookups = yield* Ref.make<ReadonlyMap<string, Lookup>>(new Map())

        /** A settled lookup's answer, else the one before it. */
        const latest = (entry: Lookup) =>
          Effect.flatMap(Deferred.poll(entry.result), done =>
            Option.match(done, {
              onNone: () => Effect.succeed(entry.stale),
              onSome: Effect.map(Option.some)
            })
          )

        /** A new lookup for `key`, forked into the layer's scope, replacing the known one. */
        const start = (key: string, lookup: Effect.Effect<A>, known: Lookup | undefined) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            const stale = known === undefined ? Option.none() : yield* latest(known)
            const entry: Lookup = { startedAt: now, result: yield* Deferred.make<A>(), stale }

            // Keys no longer asked about (gone branches) are forgotten a day later.
            yield* Ref.update(lookups, map =>
              new Map(
                Array.from(map).filter(([, other]) => now - other.startedAt < forgetAfter)
              ).set(key, entry)
            )

            yield* lookup.pipe(
              Effect.flatMap(answer => Deferred.succeed(entry.result, answer)),
              Effect.forkIn(scope)
            )

            return entry
          })

        /** The cached lookup for a key, or a new one. */
        const current = (key: string, lookup: Effect.Effect<A>) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            const known = (yield* Ref.get(lookups)).get(key)

            if (known !== undefined && now - known.startedAt < prTtl) return known

            return yield* start(key, lookup, known)
          })

        /** The cached answer; a first lookup is waited for `prWait`, then `fallback`. */
        const get = (key: string, lookup: Effect.Effect<A>): Effect.Effect<A> =>
          Effect.flatMap(current(key, lookup), entry =>
            Effect.flatMap(latest(entry), known =>
              Option.isSome(known)
                ? Effect.succeed(known.value)
                : Deferred.await(entry.result).pipe(
                    Effect.timeoutOrElse({
                      duration: prWait,
                      orElse: () => Effect.succeed(fallback)
                    })
                  )
            )
          )

        /** A new answer, waited for (and cached for `get`). */
        const refresh = (key: string, lookup: Effect.Effect<A>): Effect.Effect<A> =>
          Effect.gen(function* () {
            const known = (yield* Ref.get(lookups)).get(key)
            const entry = yield* start(key, lookup, known)

            return yield* Deferred.await(entry.result)
          })

        return { get, refresh }
      })

    const pullRequests = yield* cachedLookups(unknownPullRequest)

    const lookupPullRequest = (repo: string, branch: string) =>
      ghPermits.withPermits(1)(
        run(
          'gh',
          [
            'pr',
            'list',
            '--head',
            branch,
            '--state',
            'all',
            '--json',
            'number,state,url,closingIssuesReferences',
            '--limit',
            '1'
          ],
          repo,
          ghTimeout
        ).pipe(
          Effect.map(output =>
            Option.match(succeeded(output), {
              onNone: () => unknownPullRequest,
              onSome: parsePullRequests
            })
          )
        )
      )

    const pullRequest: ReposOperations['pullRequest'] = ({ repo, branch }) =>
      pullRequests.get(`${repo}\0${branch}`, lookupPullRequest(repo, branch))

    const prHeadLists = yield* cachedLookups<PrHeads>(Option.none())

    /** Every PR's head branch and commit, one `gh` call (none when it fails). */
    const lookupPrHeads = (repo: string): Effect.Effect<PrHeads> =>
      ghPermits.withPermits(1)(
        run(
          'gh',
          ['pr', 'list', '--state', 'all', '--limit', '1000', '--json', 'headRefName,headRefOid'],
          repo,
          prHeadsTimeout
        ).pipe(Effect.map(output => Option.flatMap(succeeded(output), parsePrHeads)))
      )

    /** Git runs that classify branches, bounded across repositories. */
    const branchGit = (cwd: string, args: ReadonlyArray<string>) =>
      branchPermits.withPermits(1)(run('git', args, cwd, gitTimeout))

    const branchHistory: ReposOperations['branchHistory'] = directory =>
      Effect.gen(function* () {
        const marker = yield* worktreeMarker(directory)

        const output = yield* branchGit(directory, [
          'reflog',
          'show',
          '--date=unix',
          '--format=%gD%x09%gs',
          'HEAD'
        ])

        return Option.flatMap(succeeded(output), text => parseBranchHistory(text, marker))
      })

    const memos = yield* Ref.make<ReadonlyMap<string, BranchMemo>>(new Map())

    /** Whether `tip` is an ancestor of `head`: git's yes or no never changes, so it is kept. */
    const ancestry = yield* Ref.make<ReadonlyMap<string, boolean>>(new Map())

    const isAncestor = (primary: string, tip: string, head: string) =>
      Effect.gen(function* () {
        const key = `${tip}\0${head}`
        const known = (yield* Ref.get(ancestry)).get(key)

        if (known !== undefined) return known

        const output = yield* branchGit(primary, ['merge-base', '--is-ancestor', tip, head])
        const exit = Option.map(output, value => value.exitCode)

        // 0 yes, 1 no; anything else (the PR head was never fetched here) stays unknown: no.
        if (Option.isNone(exit) || (exit.value !== 0 && exit.value !== 1)) return false

        yield* Ref.update(ancestry, map =>
          new Map(map.size > 10_000 ? [] : map).set(key, exit.value === 0)
        )

        return exit.value === 0
      })

    /** The local branches some origin branch contains (one `for-each-ref --merged`, any of). */
    const containedInOrigin = (primary: string, refs: RefsListing) =>
      Effect.map(
        branchGit(primary, [
          'for-each-ref',
          '--format=%(refname)',
          ...refs.origin.map(ref => `--merged=${ref}`),
          'refs/heads'
        ]),
        output =>
          new Set(
            Option.getOrElse(succeeded(output), () => '')
              .split('\n')
              .filter(line => line.startsWith('refs/heads/'))
              .map(line => line.slice('refs/heads/'.length))
          )
      )

    /** Commits of `tip` on no origin branch and not in the default branch; none when unreadable. */
    const uniqueCount = (primary: string, tip: string, defaultBranch: string | undefined) =>
      Effect.map(
        branchGit(primary, [
          'rev-list',
          '--count',
          tip,
          '--not',
          '--remotes=origin',
          ...(defaultBranch === undefined ? [] : [`refs/heads/${defaultBranch}`])
        ]),
        output =>
          Option.flatMap(succeeded(output), text => {
            const count = Number(text.trim())

            return Number.isInteger(count) ? Option.some(count) : Option.none()
          })
      )

    const branches: ReposOperations['branches'] = ({ primary, fresh, names }) =>
      Effect.gen(function* () {
        const listed = succeeded(
          yield* branchGit(primary, [
            'for-each-ref',
            `--format=${refsFormat}`,
            'refs/heads',
            'refs/remotes/origin'
          ])
        )

        if (Option.isNone(listed)) return Option.none<RepoBranches>()

        const refs = parseRefs(listed.value)

        // No remote-tracking refs: no origin remote (or never fetched), nothing to compare with.
        if (refs.origin.length === 0) return Option.none<RepoBranches>()

        const defaultBranch = defaultBranchOf(refs)
        const wanted = names === undefined ? undefined : new Set(names)

        const leftover = leftoverHeads(refs, defaultBranch)

        const candidates = leftover.filter(head => wanted === undefined || wanted.has(head.name))

        const defaultTip = refs.heads.find(head => head.name === defaultBranch)?.tip ?? ''
        const remoteKey = [...refs.origin, defaultTip].join('\n')
        const known = (yield* Ref.get(memos)).get(primary)

        const contained =
          known !== undefined && known.refsKey === listed.value
            ? known.contained
            : leftover.length === 0
              ? new Set<string>()
              : yield* containedInOrigin(primary, refs)

        const counts = new Map(
          known !== undefined && known.remoteKey === remoteKey ? known.counts : []
        )

        const prHeads: PrHeads = candidates.every(head => contained.has(head.name))
          ? Option.some(new Map())
          : fresh
            ? yield* prHeadLists.refresh(primary, lookupPrHeads(primary))
            : yield* prHeadLists.get(primary, lookupPrHeads(primary))

        const classify = (head: HeadRef) =>
          Effect.gen(function* () {
            const inOrigin = contained.has(head.name)
            const headsFor = Option.map(prHeads, map => map.get(head.name) ?? [])

            const ancestorOf =
              inOrigin || Option.isNone(headsFor) || headsFor.value.includes(head.tip)
                ? []
                : yield* Effect.filter(ancestryChecks(head.tip, headsFor.value), prHead =>
                    isAncestor(primary, head.tip, prHead)
                  )

            const verdict = onGitHub({ tip: head.tip, inOrigin, prHeads: headsFor, ancestorOf })

            const unique =
              verdict !== false
                ? Option.none<number>()
                : counts.has(head.tip)
                  ? Option.fromNullishOr(counts.get(head.tip))
                  : yield* uniqueCount(primary, head.tip, defaultBranch)

            if (Option.isSome(unique)) counts.set(head.tip, unique.value)

            const branch: LeftoverBranch = {
              name: head.name,
              tip: head.tip,
              subject: head.subject,
              committedAt: head.committedAt,
              onGitHub: verdict
            }

            return Option.isSome(unique) ? { ...branch, unique: unique.value } : branch
          })

        const leftovers = yield* Effect.forEach(candidates, classify, { concurrency: 4 })

        // Containment covers every local branch whatever `names` asked, so it is kept as is.
        yield* Ref.update(memos, map =>
          new Map(map).set(primary, { refsKey: listed.value, contained, remoteKey, counts })
        )

        const facts: RepoBranches = {
          defaultBranch,
          checkedOut: new Map(
            refs.heads.flatMap(head =>
              head.worktree === undefined ? [] : [[head.name, head.worktree] as const]
            )
          ),
          leftovers: leftovers.toSorted((left, right) => right.committedAt - left.committedAt)
        }

        return Option.some(facts)
      }).pipe(Effect.withSpan('repos.branches'))

    const fetchOrigin: ReposOperations['fetchOrigin'] = primary =>
      Effect.gen(function* () {
        const output = yield* run(
          'git',
          ['fetch', '--prune', '--quiet', 'origin'],
          primary,
          fetchTimeout,
          true
        )

        if (Option.isSome(output) && output.value.exitCode === 0) return

        return yield* new GitFetchError({
          directory: primary,
          message: Option.match(output, {
            onNone: () => 'git fetch did not finish',
            onSome: value => gitReason(value.stderr, 'git fetch failed')
          })
        })
      }).pipe(Effect.withSpan('repos.fetch-origin'))

    const deleteBranch: ReposOperations['deleteBranch'] = ({ primary, name }) =>
      Effect.gen(function* () {
        const output = yield* run('git', ['branch', '-D', '--', name], primary, gitTimeout, true)

        if (Option.isSome(output) && output.value.exitCode === 0) return

        return yield* new BranchDeleteError({
          directory: primary,
          branch: name,
          message: Option.match(output, {
            onNone: () => 'git did not answer',
            onSome: value => gitReason(value.stderr, 'git refused')
          })
        })
      }).pipe(Effect.withSpan('repos.delete-branch'))

    const operations: ReposOperations = {
      list,
      checkout,
      branchHistory,
      folders,
      inspect,
      pullRequest,
      branches,
      fetchOrigin,
      deleteBranch
    }

    return operations
  })

const HomeDirectory = Config.String('HOME').pipe(Config.withDefault(homedir()))

/** Launcher roots from `VLTRA_LAUNCHER_ROOTS` (read once, when the layer is built). */
export const ReposLive = Layer.effect(
  Repos,
  Effect.gen(function* () {
    const configured = yield* Config.option(Config.String('VLTRA_LAUNCHER_ROOTS'))
    const home = yield* HomeDirectory

    return yield* makeRepos({ roots: launcherRoots(configured, home) })
  }).pipe(Effect.orDie)
).pipe(
  Layer.provide(NodeChildProcessSpawner.layer),
  Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))
)
