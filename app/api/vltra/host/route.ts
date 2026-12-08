import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { hostResponse } from '@/server/vltra-api/reads'

/** The host's load, memory, pressure and disk (`hostResponse`). */
export async function GET() {
  // Reads `/proc` at request time.
  await connection()

  return await runVltra(hostResponse)
}
