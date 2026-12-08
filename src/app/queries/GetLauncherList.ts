import { LauncherList } from '#domain/Vltra'
import { Effect } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/** PR lookups, or a repository's PR heads (its leftover branches), still running. */
export const hasPendingLookups = (list: LauncherList) =>
  list.entries.some(
    entry =>
      entry.worktrees.some(worktree => worktree.pr.state === 'unknown') ||
      (entry.kind === 'repo' &&
        (entry.branches ?? []).some(branch => branch.onGitHub === 'unknown'))
  )

/**
 * The launcher's repos, folders and worktrees with their PRs (`GET /api/vltra/launcher`): the
 * launcher's rows and a row's PR badge read it. Read on mount, when the launcher opens and after a
 * launch or a new session (`ReloadLauncherList`), every 5 seconds while PR lookups are still
 * running (`unknown`), else every 5 minutes (the server caches PR lookups for as long). This
 * browser's last list (`persist`, the shell's `QueryPersistence`) shows until it answers, so an
 * app just opened has a launcher at once; a failed read keeps the last.
 */
export class GetLauncherList extends Query.Service<GetLauncherList>()('vltra/GetLauncherList', {
  success: LauncherList,
  error: VltraDisconnected,
  staleTime: '1 minute',
  refetchInterval: result =>
    AsyncResult.isSuccess(result) && hasPendingLookups(result.value) ? '5 seconds' : '5 minutes',
  persist: true
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () => vltra.launcherList
    })
  )
}
