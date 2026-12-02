import path from 'node:path'
import { Effect, Option } from 'effect'
import { isWithin } from '@/lib/data/vltra/checkouts'
import type { TestDatabases } from '@/lib/data/vltra/types'
import { Docker } from '@/lib/services/docker/service'
import type { LabelledContainer } from '@/lib/services/docker/service'

// A retired checkout's test databases (DESIGN.md "Launcher and worktrees" → Retire): o-o's and
// yolk-sdk's `pnpm test:pg` keep one warm PostgreSQL container per checkout, labelled with the
// checkout's path, until `test:pg down`. Retiring a worktree never ran that, so they piled up for
// good. After a retirement Vltra removes the containers labelled for it; it never fails the
// retirement over them, and Box's own timer collects whatever is left.

/** The labels whose value is the checkout a test database belongs to. */
export const testDatabaseLabels: ReadonlyArray<string> = ['o-o.test-pg', 'yolk.test-pg']

/** The containers labelled for a checkout at one of `places` (or a folder inside it). */
export const checkoutContainers = (
  containers: ReadonlyArray<LabelledContainer>,
  places: ReadonlyArray<string>
): ReadonlyArray<LabelledContainer> =>
  containers.filter(
    container =>
      path.isAbsolute(container.value) &&
      places.some(place => isWithin(path.resolve(container.value), place))
  )

const unchecked = (reason: string): Option.Option<TestDatabases> =>
  Option.some({ outcome: 'unchecked', reason })

/**
 * Removes the test databases of the checkout at `places` (its canonical path and the one it was
 * asked by): what happened, or none when there were none (or no Docker on this host). Never fails.
 */
export const removeTestDatabases = (
  places: ReadonlyArray<string>
): Effect.Effect<Option.Option<TestDatabases>, never, Docker> =>
  Effect.gen(function* () {
    const docker = yield* Docker
    const listed = yield* Effect.forEach(testDatabaseLabels, label => docker.labelled(label))
    const found = checkoutContainers(listed.flat(), places)

    if (found.length === 0) return Option.none<TestDatabases>()

    const ids = [...new Set(found.map(container => container.id))]

    return yield* docker.remove(ids).pipe(
      Effect.as(Option.some<TestDatabases>({ outcome: 'removed', count: ids.length })),
      Effect.catchTag('DockerRemoveError', error =>
        Effect.succeed(
          Option.some<TestDatabases>({ outcome: 'kept', count: ids.length, reason: error.message })
        )
      )
    )
  }).pipe(
    Effect.catchTag('DockerUnavailableError', error => {
      switch (error.reason) {
        case 'missing':
          return Effect.succeed(Option.none<TestDatabases>())
        case 'unreachable':
          return Effect.succeed(unchecked('Docker unreachable'))
        case 'unreadable':
          return Effect.succeed(unchecked("Docker's answer unreadable"))
      }
    }),
    // The worktree is gone already: nothing here may turn that into a failure.
    Effect.catchDefect(defect =>
      Effect.logWarning('test databases: unexpected failure', defect).pipe(
        Effect.as(unchecked('unexpected error'))
      )
    ),
    Effect.withSpan('launcher.retire.test-databases')
  )
