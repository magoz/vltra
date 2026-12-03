import path from 'node:path'
import { Effect, Option } from 'effect'
import { isWithin } from '@/lib/data/vltra/checkouts'
import type { TestDatabases } from '@/lib/data/vltra/types'
import { Docker } from '@/lib/services/docker/service'
import type { DockerRemoveError, DockerUnavailableError } from '@/lib/services/docker/service'

// A retired checkout's test databases (DESIGN.md "Launcher and worktrees" → Retire): projects keep
// Docker containers (and named volumes) per checkout, labelled with the checkout's path: the
// generic `dev.checkout` (Geoplan Neo; what `provision retire` removes), or o-o's and yolk-sdk's
// own `test:pg` labels, until `test:pg down`. Retiring a worktree never ran that, so they piled up
// for good. After a retirement Vltra removes what is labelled for it (a backstop once
// `worktree-manage` runs `provision retire`); it never fails the retirement over them, and Box's
// own timer collects whatever is left.

/** The labels o-o's and yolk-sdk's `test:pg` put on their containers: the checkout's path. */
export const testDatabaseLabels: ReadonlyArray<string> = ['o-o.test-pg', 'yolk.test-pg']

/** The label every container and named volume a project makes for a checkout carries. */
export const checkoutLabel = 'dev.checkout'

/** What is labelled for a checkout at one of `places` (or a folder inside it: `test:pg`'s). */
export const checkoutLabelled = <A extends { readonly value: string }>(
  labelled: ReadonlyArray<A>,
  places: ReadonlyArray<string>
): ReadonlyArray<A> =>
  labelled.filter(
    item =>
      path.isAbsolute(item.value) && places.some(place => isWithin(path.resolve(item.value), place))
  )

/**
 * What is labelled exactly a checkout at one of `places`: `dev.checkout` names a checkout, so a
 * folder inside it is another checkout (nested), whose data stays, as `provision retire` leaves it.
 */
export const checkoutLabelledExactly = <A extends { readonly value: string }>(
  labelled: ReadonlyArray<A>,
  places: ReadonlyArray<string>
): ReadonlyArray<A> =>
  labelled.filter(
    item =>
      path.isAbsolute(item.value) &&
      places.some(place => path.resolve(place) === path.resolve(item.value))
  )

/** What a removal was about: containers, and named volumes only when there were any. */
type Counts = { readonly count: number; readonly volumes?: number }

const countsOf = (containers: number, volumes: number): Counts =>
  volumes === 0 ? { count: containers } : { count: containers, volumes }

const unchecked = (reason: string): Option.Option<TestDatabases> =>
  Option.some({ outcome: 'unchecked', reason })

/** Why a removal failed (Docker refused it, or stopped answering while removing), if it did. */
const removeFailure = (removal: Effect.Effect<void, DockerRemoveError | DockerUnavailableError>) =>
  removal.pipe(
    Effect.as(Option.none<string>()),
    Effect.catch(error => Effect.succeed(Option.some(error.message)))
  )

/**
 * Removes the test databases of the checkout at `places` (its canonical path and the one it was
 * asked by): its containers, then its named volumes (a volume goes once no container uses it;
 * when the containers stay, the volumes are not tried). What happened (`kept` counts the batch
 * that failed: Docker may have removed some of it), or none when there were none (or no Docker on
 * this host). Never fails.
 */
export const removeTestDatabases = (
  places: ReadonlyArray<string>
): Effect.Effect<Option.Option<TestDatabases>, never, Docker> =>
  Effect.gen(function* () {
    const docker = yield* Docker
    const testPg = yield* Effect.forEach(testDatabaseLabels, label => docker.labelled(label))
    const generic = yield* docker.labelled(checkoutLabel)
    const volumes = yield* docker.labelledVolumes(checkoutLabel)

    const containers = [
      ...checkoutLabelled(testPg.flat(), places),
      ...checkoutLabelledExactly(generic, places)
    ]

    const ids = [...new Set(containers.map(item => item.id))]
    const names = [...new Set(checkoutLabelledExactly(volumes, places).map(item => item.name))]

    if (ids.length === 0 && names.length === 0) return Option.none<TestDatabases>()

    const kept = (counts: Counts, reason: string) =>
      Option.some<TestDatabases>({ outcome: 'kept', ...counts, reason })

    const containersFailed = yield* removeFailure(
      ids.length === 0 ? Effect.void : docker.remove(ids)
    )

    if (Option.isSome(containersFailed)) {
      return kept(countsOf(ids.length, names.length), containersFailed.value)
    }

    const volumesFailed = yield* removeFailure(
      names.length === 0 ? Effect.void : docker.removeVolumes(names)
    )

    if (Option.isSome(volumesFailed)) return kept(countsOf(0, names.length), volumesFailed.value)

    return Option.some<TestDatabases>({ outcome: 'removed', ...countsOf(ids.length, names.length) })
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
