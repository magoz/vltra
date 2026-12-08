import type { MergedPulls, PromptsByProject, StatsHours, StatsReport } from '#domain/Vltra'
import { Deferred, Effect, Layer, Ref, Result } from 'effect'
import { StatsReadFailed, StatsReads } from '../services/StatsReads.ts'

/** What a memory read answers: a value, or the server's words for a failure. */
export type StatsAnswer<A> = Result.Result<A, string>

/**
 * `StatsReads` in memory for tests: each route answers its Ref (a value, or the server's words for a failure) and
 * records its query as `<route>?<query>`, in order. While `held` is set, the report waits for it.
 */
export const makeMemoryStatsReads = (answers: {
  readonly report: StatsAnswer<StatsReport>
  readonly hours: StatsAnswer<StatsHours>
  readonly projects: StatsAnswer<PromptsByProject>
  readonly github: StatsAnswer<MergedPulls>
}) =>
  Effect.gen(function* () {
    const report = yield* Ref.make(answers.report)
    const hours = yield* Ref.make(answers.hours)
    const projects = yield* Ref.make(answers.projects)
    const github = yield* Ref.make(answers.github)
    const reads = yield* Ref.make<ReadonlyArray<string>>([])
    const held = yield* Ref.make<Deferred.Deferred<void> | undefined>(undefined)

    const read =
      <A>(route: string, ref: Ref.Ref<StatsAnswer<A>>) =>
      (query: string) =>
        Effect.gen(function* () {
          yield* Ref.update(reads, all => [...all, `${route}?${query}`])

          return yield* Result.match(yield* Ref.get(ref), {
            onSuccess: value => Effect.succeed(value),
            onFailure: message => Effect.fail(new StatsReadFailed({ message }))
          })
        })

    const layer = Layer.succeed(
      StatsReads,
      StatsReads.of({
        report: query =>
          Effect.gen(function* () {
            const gate = yield* Ref.get(held)

            if (gate !== undefined) yield* Deferred.await(gate)

            return yield* read('stats', report)(query)
          }),
        hours: read('stats/hours', hours),
        projects: read('stats/projects', projects),
        github: read('stats/github', github)
      })
    )

    return { layer, report, hours, projects, github, reads, held }
  })

export type MemoryStatsReads = Effect.Success<ReturnType<typeof makeMemoryStatsReads>>
