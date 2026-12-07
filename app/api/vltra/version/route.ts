import { connection } from 'next/server'
import { buildId } from '@/lib/runtime/build-id'
import { versionResponse } from '@/server/vltra-api/reads'

/** The build this server runs (`{ build }`): an open page reloads when it is not its own. */
export async function GET() {
  await connection()

  return versionResponse(await buildId())
}
