import type { LiveVltra } from '#domain/Board'
import { Effect, Predicate, Schema, SchemaIssue, SchemaTransformation } from 'effect'

/** What an opaque live vltra's JSON form says: how many sessions it lists. */
const LiveSummary = Schema.Struct({ sessions: Schema.Number })

const isLive = (input: unknown): input is LiveVltra =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, 'rows') &&
  input.rows instanceof Map &&
  Predicate.hasProperty(input, 'projects') &&
  input.projects instanceof Map &&
  Predicate.hasProperty(input, 'worktrees') &&
  input.worktrees instanceof Map &&
  Predicate.hasProperty(input, 'launches') &&
  Array.isArray(input.launches)

/**
 * The live vltra in a Model or props, opaque on the wire: its JSON form is a count, not every
 * session (DevTools encodes the Model on every update in dev). Nothing decodes it back.
 */
export const OpaqueLiveVltra = Schema.declare(isLive, {
  expected: 'LiveVltra',
  toCodecJson: () =>
    Schema.link<LiveVltra>()(
      LiveSummary,
      SchemaTransformation.transformEffect<LiveVltra, typeof LiveSummary.Type>({
        decode: () =>
          Effect.fail(
            new SchemaIssue.InvalidValue({ message: 'A live vltra is not rebuilt from its count' })
          ),
        encode: live => Effect.succeed({ sessions: live.rows.size })
      })
    )
})

/**
 * The live vltra and the clock as Stats drew them (the Next app's `useSampledLive`): taken when
 * the tab's data changes (a read answers, the range or the filter changes), not on every live
 * event, so the charts that count Vltra's sessions follow them at the next data refresh instead
 * of being drawn again about once a second while agents work.
 */
export const StatsSample = Schema.Struct({ view: OpaqueLiveVltra, now: Schema.Number })

export type StatsSample = typeof StatsSample.Type
