import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { launcherResponse } from '@/server/vltra-api/reads'

/** The launcher's list (`launcherResponse`). */
export async function GET() {
  // Reads the disk and the in-process watcher, so it runs per request.
  await connection()

  return await runVltra(launcherResponse)
}
