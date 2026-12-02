import { Effect, Option, Schema } from 'effect'
import { connection } from 'next/server'
import { loadHostUsage } from '@/lib/data/vltra/host'
import { HostUsage } from '@/lib/data/vltra/types'
import { runVltra } from '@/lib/runtime/vltra-runtime'

const encodeUsage = Schema.encodeEffect(HostUsage)

const noStore = { 'cache-control': 'no-store' }

/**
 * Who uses the host: the sampler's latest sample (every 10 s) by session, services and leftovers.
 * Reads no `/proc` itself, so it answers at once; `503` until the sampler has a sample (the first
 * second after boot, or off Linux).
 */
export async function GET() {
  await connection()

  return await runVltra(
    loadHostUsage.pipe(
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.succeed(
              Response.json({ error: 'unavailable' }, { status: 503, headers: noStore })
            ),
          onSome: usage =>
            Effect.map(encodeUsage(usage), body => Response.json(body, { headers: noStore }))
        })
      ),
      Effect.withSpan('api.vltra.host.usage'),
      Effect.catchTag('SchemaError', error =>
        Effect.logError('api.vltra.host.usage failed', error.message).pipe(
          Effect.as(Response.json({ error: 'Internal error' }, { status: 500 }))
        )
      )
    )
  )
}
