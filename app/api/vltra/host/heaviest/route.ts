import { Effect, Option, Schema } from 'effect'
import { connection } from 'next/server'
import { loadHeaviest } from '@/lib/data/vltra/host'
import { HostHeaviest } from '@/lib/data/vltra/types'
import { runVltra } from '@/lib/runtime/vltra-runtime'

const encodeHeaviest = Schema.encodeEffect(HostHeaviest)

const noStore = { 'cache-control': 'no-store' }

/**
 * The five process groups taking most of the host, with where they run. Walks `/proc`, so only
 * read while the header's panel (or the phone's sheet) is open; the walk is bounded (`Host`), so
 * it runs to its end even when the panel closes meanwhile.
 */
export async function GET() {
  await connection()

  return await runVltra(
    loadHeaviest.pipe(
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.succeed(
              Response.json({ error: 'unavailable' }, { status: 503, headers: noStore })
            ),
          onSome: heaviest =>
            Effect.map(encodeHeaviest(heaviest), body => Response.json(body, { headers: noStore }))
        })
      ),
      Effect.withSpan('api.vltra.host.heaviest'),
      Effect.catchTag('SchemaError', error =>
        Effect.logError('api.vltra.host.heaviest failed', error.message).pipe(
          Effect.as(Response.json({ error: 'Internal error' }, { status: 500 }))
        )
      )
    )
  )
}
