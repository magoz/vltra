import { runVltra } from '@/lib/runtime/vltra-runtime'
import { branchResponse } from '@/server/vltra-api/reads'

/** `POST { task }` → a branch name for the launcher (`branchResponse`). */
export async function POST(request: Request) {
  return await runVltra(branchResponse(request))
}
