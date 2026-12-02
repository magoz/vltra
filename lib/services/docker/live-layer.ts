import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import * as NodePath from '@effect/platform-node/NodePath'
import { Effect, Layer, Option, Predicate, Stream } from 'effect'
import type { Duration } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/unstable/process'
import { isLabelKey, labelledArgs, parseLabelled, removeArgs } from '@/lib/services/docker/cli'
import { Docker, DockerRemoveError, DockerUnavailableError } from '@/lib/services/docker/service'
import type { DockerOperations } from '@/lib/services/docker/service'

export type DockerOptions = {
  /** Extra environment for `docker` (tests put a fake one first on `PATH`). */
  readonly env?: Readonly<Record<string, string>>
  /** Bounds: listing reads the daemon only; removing kills and deletes. */
  readonly listTimeout?: Duration.Input
  readonly removeTimeout?: Duration.Input
}

type Output = { readonly stdout: string; readonly exitCode: number }

const unavailable = (reason: DockerUnavailableError['reason'], message: string) =>
  new DockerUnavailableError({ reason, message })

export const makeDocker = (options: DockerOptions = {}) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const env = { ...options.env }
    const listTimeout = options.listTimeout ?? '15 seconds'
    const removeTimeout = options.removeTimeout ?? '60 seconds'

    /**
     * `docker` (argv, no shell, stdin closed, stderr dropped: it is never shown), bounded:
     * interruption and the timeout stop it (SIGTERM, then SIGKILL).
     */
    const docker = (
      args: ReadonlyArray<string>,
      timeout: Duration.Input
    ): Effect.Effect<Output, DockerUnavailableError> =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* ChildProcess.make('docker', args, {
            env,
            extendEnv: true,
            stdin: 'ignore',
            stderr: 'ignore',
            forceKillAfter: '3 seconds'
          })

          const [stdout, exitCode] = yield* Effect.all(
            [handle.stdout.pipe(Stream.decodeText, Stream.mkString), handle.exitCode],
            { concurrency: 2 }
          )

          const output: Output = { stdout, exitCode }

          return output
        })
      ).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.mapError(error =>
          Predicate.isTagged(error.reason, 'NotFound')
            ? unavailable('missing', 'docker is not installed')
            : unavailable('unreachable', 'docker could not run')
        ),
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () => Effect.fail(unavailable('unreachable', 'docker did not answer'))
        })
      )

    const labelled: DockerOperations['labelled'] = label =>
      Effect.gen(function* () {
        if (!isLabelKey(label)) return yield* Effect.die(new Error(`Not a label key: ${label}`))

        const { stdout, exitCode } = yield* docker(labelledArgs(label), listTimeout)

        // The CLI exits 1 when it cannot reach the daemon (not running, socket permissions).
        if (exitCode !== 0) {
          return yield* unavailable('unreachable', 'the Docker daemon did not answer')
        }

        return yield* Option.match(parseLabelled(stdout), {
          onNone: () => Effect.fail(unavailable('unreadable', 'docker answered an unknown list')),
          onSome: Effect.succeed
        })
      }).pipe(Effect.withSpan('docker.labelled'))

    const remove: DockerOperations['remove'] = ids =>
      Effect.gen(function* () {
        if (ids.length === 0) return

        const args = removeArgs(ids)

        if (Option.isNone(args)) return yield* Effect.die(new Error('Not container ids'))

        const { exitCode } = yield* docker(args.value, removeTimeout)

        if (exitCode !== 0) {
          return yield* new DockerRemoveError({ message: 'Docker could not remove it' })
        }
      }).pipe(Effect.withSpan('docker.remove'))

    const operations: DockerOperations = { labelled, remove }

    return operations
  })

export const DockerLive = Layer.effect(Docker, makeDocker()).pipe(
  Layer.provide(NodeChildProcessSpawner.layer),
  Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))
)
