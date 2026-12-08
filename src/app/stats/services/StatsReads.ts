import { MergedPulls, PromptsByProject, StatsHours, StatsReport } from '#domain/Vltra'
import { Context, Effect, Layer, Option, Schema } from 'effect'
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'

/** A Stats read failed: the server's words (`{ error }`), else what went wrong. */
export class StatsReadFailed extends Schema.TaggedError<StatsReadFailed>()('StatsReadFailed', {
  message: Schema.String
}) {}

const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.String }))

/**
 * The Stats tab's reads (DESIGN.md "Stats"), plain `GET`s of the Stats routes with a query
 * (`statsQuery`: the range, `tz`, the OpenCode project): OpenCode's numbers per bucket, prompts per
 * hour, prompts by project, your merged pull requests. Each route passes the request's signal on,
 * so a read the page drops stops on the server too.
 */
export class StatsReads extends Context.Service<
  StatsReads,
  {
    readonly report: (query: string) => Effect.Effect<StatsReport, StatsReadFailed>
    readonly hours: (query: string) => Effect.Effect<StatsHours, StatsReadFailed>
    readonly projects: (query: string) => Effect.Effect<PromptsByProject, StatsReadFailed>
    readonly github: (query: string) => Effect.Effect<MergedPulls, StatsReadFailed>
  }
>()('stats/StatsReads') {
  /** Over the page's `HttpClient`, on its origin. */
  static readonly layerBrowser = Layer.effect(
    StatsReads,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient

      const read =
        <A, I>(path: string, schema: Schema.Codec<A, I>) =>
        (query: string) =>
          HttpClientRequest.get(`/api/vltra/${path}?${query}`).pipe(
            HttpClientRequest.setHeader('cache-control', 'no-store'),
            client.execute,
            Effect.mapError(() => new StatsReadFailed({ message: 'Vltra is not reachable' })),
            Effect.flatMap(response =>
              response.status >= 200 && response.status < 300
                ? HttpClientResponse.schemaBodyJson(schema)(response).pipe(
                    Effect.mapError(() => new StatsReadFailed({ message: 'Unexpected stats' }))
                  )
                : response.json.pipe(
                    Effect.orElseSucceed(() => undefined),
                    Effect.flatMap(body =>
                      Effect.fail(
                        new StatsReadFailed({
                          message: Option.match(decodeFailure(body), {
                            onNone: () => `Stats failed (${response.status})`,
                            onSome: ({ error }) => error
                          })
                        })
                      )
                    )
                  )
            )
          )

      return StatsReads.of({
        report: read('stats', StatsReport),
        hours: read('stats/hours', StatsHours),
        projects: read('stats/projects', PromptsByProject),
        github: read('stats/github', MergedPulls)
      })
    })
  )
}
