import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import * as NodePath from '@effect/platform-node/NodePath'
import { Effect, Layer, Option, Stream } from 'effect'
import type { Duration } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/unstable/process'
import {
  managerReason,
  parsePlan,
  parseRetired,
  planArgs,
  retireArgs,
  withoutPaneEnv
} from '@/lib/services/worktrees/manage'
import { Worktrees, WorktreeRetireError } from '@/lib/services/worktrees/service'
import type { UnmarkedCheckout, WorktreesOperations } from '@/lib/services/worktrees/service'

export type WorktreesOptions = {
  /** The environment `worktree-manage` gets, before `HERDR_*` is dropped (default: Vltra's). */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Bounds (the dotfiles plugin's): a plan reads git, Herdr and every lease; a retirement deletes. */
  readonly planTimeout?: Duration.Input
  readonly retireTimeout?: Duration.Input
}

const receipts = 'inspect ~/.local/state/worktree-manager receipts before retrying'

type Output = { readonly stdout: string; readonly stderr: string; readonly exitCode: number }

export const makeWorktrees = (options: WorktreesOptions = {}) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const env = withoutPaneEnv(options.env ?? process.env)
    const planTimeout = options.planTimeout ?? '5 minutes'
    const retireTimeout = options.retireTimeout ?? '15 minutes'

    /**
     * `worktree-manage` (argv, no shell, its own process group, in the primary checkout), bounded:
     * interruption and the timeout SIGTERM the group, which worktree-manage answers by stopping
     * its own commands (about 2s), then SIGKILL.
     */
    const manage = (
      checkout: UnmarkedCheckout,
      args: ReadonlyArray<string>,
      timeout: Duration.Input
    ): Effect.Effect<Option.Option<Output>> =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* ChildProcess.make('worktree-manage', args, {
            cwd: checkout.primary,
            env,
            extendEnv: false,
            stdin: 'ignore',
            forceKillAfter: '5 seconds'
          })

          const [stdout, stderr, exitCode] = yield* Effect.all(
            [
              handle.stdout.pipe(Stream.decodeText, Stream.mkString),
              handle.stderr.pipe(Stream.decodeText, Stream.mkString),
              handle.exitCode
            ],
            { concurrency: 3 }
          )

          const output: Output = { stdout, stderr, exitCode }

          return Option.some(output)
        })
      ).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.timeoutOrElse({ duration: timeout, orElse: () => Effect.succeed(Option.none()) }),
        Effect.catch(error =>
          Effect.logWarning('worktree-manage could not run', error.message).pipe(
            Effect.as(Option.none<Output>())
          )
        )
      )

    const fail = (checkout: UnmarkedCheckout, message: string) =>
      Effect.fail(new WorktreeRetireError({ directory: checkout.directory, message }))

    const retireUnmarked: WorktreesOperations['retireUnmarked'] = checkout =>
      Effect.gen(function* () {
        const planned = yield* manage(checkout, planArgs(checkout), planTimeout)

        if (Option.isNone(planned)) {
          return yield* fail(checkout, 'worktree-manage did not answer; nothing was changed')
        }

        if (planned.value.exitCode !== 0) {
          return yield* fail(checkout, `${managerReason(planned.value.stderr)}; checkout kept`)
        }

        const token = parsePlan(planned.value.stdout, checkout.directory)

        if (Option.isNone(token)) {
          return yield* fail(checkout, 'worktree-manage answered an unknown plan; checkout kept')
        }

        const retired = yield* manage(checkout, retireArgs(checkout, token.value), retireTimeout)

        if (Option.isNone(retired)) {
          return yield* fail(checkout, `worktree-manage did not finish; ${receipts}`)
        }

        if (retired.value.exitCode !== 0) {
          return yield* fail(checkout, `${managerReason(retired.value.stderr)}; ${receipts}`)
        }

        return yield* Option.match(parseRetired(retired.value.stdout, checkout.directory), {
          onNone: () => fail(checkout, `worktree-manage answered an unknown result; ${receipts}`),
          onSome: Effect.succeed
        })
      }).pipe(Effect.withSpan('worktrees.retire-unmarked'))

    const operations: WorktreesOperations = { retireUnmarked }

    return operations
  })

export const WorktreesLive = Layer.effect(Worktrees, makeWorktrees()).pipe(
  Layer.provide(NodeChildProcessSpawner.layer),
  Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))
)
