import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { settingsResponse } from '@/server/vltra-api/reads'

/** The user's settings (`settingsResponse`). */
export async function GET() {
  await connection()

  return await runVltra(settingsResponse)
}
