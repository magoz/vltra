import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { usageResponse } from '@/server/vltra-api/reads'

/** The subscription quotas (`usageResponse`). */
export async function GET() {
  // Reads the usage dashboard at request time.
  await connection()

  return await runVltra(usageResponse)
}
