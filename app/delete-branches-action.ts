'use server'

import { Effect, Schema } from 'effect'
import { headers } from 'next/headers'
import { VltraActionValue, toActionResult } from '@/app/vltra-action-result'
import { requireSameOrigin } from '@/server/http/same-origin'
import { deleteBranches } from '@/lib/data/vltra/branch-cleanup'
import { DeleteBranchesInput } from '@/lib/data/vltra/launcher'
import type { BranchDeletions } from '@/lib/data/vltra/types'
import { runVltra } from '@/lib/runtime/vltra-runtime'

/**
 * Delete local branches of one repository: those on GitHub only after `git fetch --prune` and a
 * fresh look at GitHub, those only here only while their tip is the one shown. Never a checked-out
 * or default branch, never a remote one. Each branch's outcome comes back in the value.
 */
export const deleteBranchesAction = async (
  input: DeleteBranchesInput
): Promise<VltraActionValue<BranchDeletions>> => {
  const requestHeaders = await headers()

  return await runVltra(
    Effect.gen(function* () {
      yield* requireSameOrigin(requestHeaders)

      const decoded = yield* Schema.decodeUnknownEffect(DeleteBranchesInput)(input)

      return VltraActionValue.Success(yield* deleteBranches(decoded))
    }).pipe(toActionResult('action.vltra.delete-branches'))
  )
}
