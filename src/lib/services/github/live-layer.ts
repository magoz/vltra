import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import * as NodePath from '@effect/platform-node/NodePath'
import { Clock, Duration, Effect, Layer, Option, Semaphore, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import {
  failureMessage,
  mergedQuery,
  pageSize,
  parseSearchPage,
  searchCap,
  searchDocument
} from '@/lib/services/github/search'
import type { SearchPage } from '@/lib/services/github/search'
import {
  isRateLimited,
  isRestPath,
  parseRestAnswer,
  remember,
  restBackoff
} from '@/lib/services/github/rest'
import type { RestBackoff } from '@/lib/services/github/rest'
import {
  GitHub,
  GitHubRateLimitedError,
  GitHubUnavailableError
} from '@/lib/services/github/service'
import type {
  GitHubOperations,
  MergedPull,
  MergeWindow,
  RestSeed
} from '@/lib/services/github/service'

export type GitHubOptions = {
  /** Extra environment for `gh` (tests put a fake one first on `PATH`). */
  readonly env?: Readonly<Record<string, string>>
}

const ghTimeout = Duration.seconds(20)

/** `gh` processes at once (each is a GitHub API call). */
const ghConcurrency = 2

const quietEnv = { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }

const unavailable = (message: string) => new GitHubUnavailableError({ message })

export const makeGitHub = (options: GitHubOptions = {}) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const permits = yield* Semaphore.make(ghConcurrency)
    const env = { ...quietEnv, ...options.env }

    /** `gh <args>` (argv, no shell): its stdout and exit code, or why it could not run. */
    const gh = (args: ReadonlyArray<string>) =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* ChildProcess.make('gh', args, {
            env,
            extendEnv: true,
            stdin: 'ignore',
            stderr: 'ignore'
          })

          return yield* Effect.all(
            [handle.stdout.pipe(Stream.decodeText, Stream.mkString), handle.exitCode],
            { concurrency: 2 }
          )
        })
      ).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.mapError(error => unavailable(`gh could not run: ${error.message}`)),
        Effect.timeoutOrElse({
          duration: ghTimeout,
          orElse: () => Effect.fail(unavailable('gh timed out'))
        }),
        permits.withPermits(1)
      )

    /** `gh api graphql`: its stdout, or why it failed. */
    const graphql = (variables: ReadonlyArray<string>) =>
      Effect.flatMap(
        gh(['api', 'graphql', '-f', `query=${searchDocument}`, ...variables]),
        ([stdout, exitCode]) =>
          exitCode === 0
            ? Effect.succeed(stdout)
            : Effect.fail(unavailable(failureMessage(exitCode, stdout)))
      )

    /** The last answer to each REST path, with its ETag. */
    const answers = new Map<string, RestSeed>()

    /** The rate limit's backoff, while one runs. */
    let backoff: RestBackoff | undefined

    // `gh api` exits 1 on a 304: the status line in its output (`-i`) tells, not the exit code.
    const restAnswer = (apiPath: string, seed: RestSeed | undefined) =>
      Effect.gen(function* () {
        if (!isRestPath(apiPath)) return yield* unavailable(`not a repository path: ${apiPath}`)

        const before = yield* Clock.currentTimeMillis

        if (backoff !== undefined && before < backoff.until) {
          return yield* new GitHubRateLimitedError({
            message: 'GitHub rate limit: backing off',
            until: backoff.until
          })
        }

        const kept = answers.get(apiPath) ?? seed

        const [stdout, exitCode] = yield* gh([
          'api',
          '-i',
          ...(kept === undefined ? [] : ['-H', `If-None-Match: ${kept.etag}`]),
          apiPath
        ])

        const answer = parseRestAnswer(stdout)

        if (answer !== undefined && isRateLimited(answer)) {
          backoff = restBackoff(answer, yield* Clock.currentTimeMillis, backoff)

          return yield* new GitHubRateLimitedError({
            message: `GitHub answered ${answer.status} for ${apiPath}: rate limited`,
            until: backoff.until
          })
        }

        if (answer !== undefined) backoff = undefined

        if (answer?.status === 304 && kept !== undefined) {
          remember(answers, apiPath, kept)

          return kept.body
        }

        if (answer?.status === 200) {
          if (answer.etag !== undefined) {
            remember(answers, apiPath, { etag: answer.etag, body: answer.body })
          }

          return answer.body
        }

        return yield* unavailable(
          answer === undefined
            ? failureMessage(exitCode, stdout)
            : `GitHub answered ${answer.status} for ${apiPath}`
        )
      })

    const page = (window: MergeWindow, first: number, cursor: string | undefined) =>
      Effect.flatMap(
        graphql([
          '-f',
          `q=${mergedQuery(window)}`,
          '-F',
          `first=${first}`,
          ...(cursor === undefined ? [] : ['-f', `cursor=${cursor}`])
        ]),
        stdout =>
          Option.match(parseSearchPage(stdout, window), {
            onNone: () => Effect.fail(unavailable('GitHub answer unreadable')),
            onSome: value => Effect.succeed(value)
          })
      )

    /** Every page after `first`. */
    const rest = (window: MergeWindow, first: SearchPage) =>
      Effect.gen(function* () {
        const pulls: Array<MergedPull> = [...first.pulls]
        let next = first.next

        while (next !== undefined) {
          const following = yield* page(window, pageSize, next)

          pulls.push(...following.pulls)
          next = following.next
        }

        return pulls
      })

    // Past the search's cap, the halves are read on their own (GitHub returns only the first
    // thousand of a query, however many it counts).
    const merged = (
      window: MergeWindow
    ): Effect.Effect<ReadonlyArray<MergedPull>, GitHubUnavailableError> =>
      Effect.gen(function* () {
        if (window.from >= window.to) return []

        const first = yield* page(window, pageSize, undefined)

        if (first.count <= searchCap || window.to - window.from <= 2000) {
          return yield* rest(window, first)
        }

        const middle = window.from + Math.floor((window.to - window.from) / 2)
        const left = yield* merged({ from: window.from, to: middle })
        const right = yield* merged({ from: middle, to: window.to })

        return [...left, ...right]
      })

    const mergedCount = (window: MergeWindow) =>
      window.from >= window.to
        ? Effect.succeed(0)
        : Effect.map(page(window, 1, undefined), first => first.count)

    const operations: GitHubOperations = {
      merged: window => merged(window).pipe(Effect.withSpan('github.merged')),
      mergedCount: window => mergedCount(window).pipe(Effect.withSpan('github.mergedCount')),
      rest: (apiPath, seed) => restAnswer(apiPath, seed).pipe(Effect.withSpan('github.rest'))
    }

    return operations
  })

export const GitHubLive = Layer.effect(GitHub, makeGitHub()).pipe(
  Layer.provide(NodeChildProcessSpawner.layer),
  Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))
)
