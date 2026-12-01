import { Effect, Schema } from 'effect'
import { connection } from 'next/server'
import { loadSettings } from '@/lib/data/vltra/settings'
import { VltraSettings } from '@/lib/data/vltra/types'
import { runVltra } from '@/lib/runtime/vltra-runtime'

const encodeSettings = Schema.encodeEffect(VltraSettings)

const noStore = { 'cache-control': 'no-store' }

/** The user's settings (shortcuts, snooze wake time), read again when a page comes to the front. */
export async function GET() {
  await connection()

  return await runVltra(
    loadSettings.pipe(
      Effect.flatMap(encodeSettings),
      Effect.map(body => Response.json(body, { headers: noStore })),
      Effect.withSpan('api.vltra.settings'),
      Effect.catchTag('SchemaError', error =>
        Effect.logError('api.vltra.settings failed', error.message).pipe(
          Effect.as(Response.json({ error: 'Internal error' }, { status: 500 }))
        )
      )
    )
  )
}
