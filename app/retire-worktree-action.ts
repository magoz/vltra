'use server'

import { Effect, Schema } from 'effect'
import { headers } from 'next/headers'
import { VltraActionValue, toActionResult } from '@/app/vltra-action-result'
import { requireSameOrigin } from '@/server/http/same-origin'
import { RetireWorktreeInput } from '@/domain/ProjectRpcs'
import { retireWorktree } from '@/lib/data/vltra/launcher'
import type { RetiredWorktree } from '@/domain/Vltra'
import { runVltra } from '@/lib/runtime/vltra-runtime'

/**
 * Retire a worktree on a branch whose sessions are idle (dotfiles-owned: OpenCode
 * `worktree.remove`; Pi-made: worktree-manage; never forced), then its branch when GitHub has its
 * commits; the value says what became of the branch. Refusals, Vltra's, OpenCode's and
 * worktree-manage's, come back as the error message.
 */
export const retireWorktreeAction = async (
  input: RetireWorktreeInput
): Promise<VltraActionValue<RetiredWorktree>> => {
  const requestHeaders = await headers()

  return await runVltra(
    Effect.gen(function* () {
      yield* requireSameOrigin(requestHeaders)

      const decoded = yield* Schema.decodeUnknownEffect(RetireWorktreeInput)(input)

      return VltraActionValue.Success(yield* retireWorktree(decoded))
    }).pipe(toActionResult('action.vltra.retire-worktree'))
  )
}
