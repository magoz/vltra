import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { hostUsageResponse } from '@/server/vltra-api/reads'

/** Who uses the host, and the panel graph's `?range=` (`hostUsageResponse`). */
export async function GET(request: Request) {
  await connection()

  return await runVltra(hostUsageResponse(request))
}
