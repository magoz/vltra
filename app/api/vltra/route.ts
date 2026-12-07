import { connection } from 'next/server'
import { runVltra } from '@/lib/runtime/vltra-runtime'
import { snapshotResponse } from '@/server/vltra-api/reads'

/** Vltra snapshot: projects → worktrees → root session rows (`snapshotResponse`). */
export async function GET() {
  // Reads the in-process watcher, so it must run per request, never at build time.
  await connection()

  return await runVltra(snapshotResponse)
}
