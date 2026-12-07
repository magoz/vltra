import { LauncherList } from '#domain/Vltra'
import { Effect } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * The launcher's repos, folders and worktrees with their PRs (`GET /api/vltra/launcher`): a row's
 * PR badge reads it. Read on mount and every 5 minutes while shown (the server caches PR lookups
 * for as long); nothing shows a PR before it loads.
 */
export class GetLauncherList extends Query.Service<GetLauncherList>()('vltra/GetLauncherList', {
  success: LauncherList,
  error: VltraDisconnected,
  staleTime: '1 minute',
  refetchInterval: '5 minutes'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () => vltra.launcherList
    })
  )
}
