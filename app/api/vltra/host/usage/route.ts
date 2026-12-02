import { Effect, Option, Schema } from 'effect'
import { connection } from 'next/server'
import type { NextRequest } from 'next/server'
import { loadHostUsage } from '@/lib/data/vltra/host'
import { hostRangeParam } from '@/lib/data/vltra/host-history'
import { HostUsage } from '@/lib/data/vltra/types'
import { runVltra } from '@/lib/runtime/vltra-runtime'

const encodeUsage = Schema.encodeEffect(HostUsage)

const noStore = { 'cache-control': 'no-store' }

/**
 * Who uses the host: the sampler's latest sample (every 10 s) by session, services and leftovers,
 * and the panel graph's `?range=` (`10m`, `30m`, `1h` in 60 buckets, `24h` in 48 half-hours;
 * absent: `10m`; else `400`).
 * Reads no `/proc` itself, so it answers at once; `503` until the sampler has a sample (the first
 * second after boot, or off Linux).
 */
export async function GET(request: NextRequest) {
  await connection()

  const range = hostRangeParam(request.nextUrl.searchParams.get('range'))

  if (range === undefined) {
    return Response.json(
      { error: 'range must be 10m, 30m, 1h or 24h' },
      { status: 400, headers: noStore }
    )
  }

  return await runVltra(
    loadHostUsage(range).pipe(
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
