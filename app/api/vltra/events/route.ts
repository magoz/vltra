import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { eventsResponse } from '@/server/vltra-api/reads'

/** SSE: `vltra.changed` events (`eventsResponse`). */
export async function GET() {
  await connection()

  return await runVltra(eventsResponse)
}
