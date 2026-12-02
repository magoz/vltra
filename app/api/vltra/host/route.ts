import { Effect, Option, Schema } from 'effect'
import { connection } from 'next/server'
import { loadHostSummary } from '@/lib/data/vltra/host'
import { HostSummary } from '@/lib/data/vltra/types'
import { runVltra } from '@/lib/runtime/vltra-runtime'

const encodeSummary = Schema.encodeEffect(HostSummary)

const noStore = { 'cache-control': 'no-store' }

/** The host's load, memory, pressure and disk (the header's `CPU 41% · RAM 38%`), its last hour. */
export async function GET() {
  // Reads `/proc` at request time.
  await connection()

  return await runVltra(
    loadHostSummary.pipe(
      Effect.flatMap(
        Option.match({
          // Not Linux: the header shows nothing.
          onNone: () =>
            Effect.succeed(
              Response.json({ error: 'unavailable' }, { status: 503, headers: noStore })
            ),
          onSome: summary =>
            Effect.map(encodeSummary(summary), body => Response.json(body, { headers: noStore }))
        })
      ),
      Effect.withSpan('api.vltra.host'),
      Effect.catchTag('SchemaError', error =>
        Effect.logError('api.vltra.host failed', error.message).pipe(
          Effect.as(Response.json({ error: 'Internal error' }, { status: 500 }))
        )
      )
    )
  )
}
