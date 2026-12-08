import { MergesStatus } from '#domain/Merges'
import { Effect } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * The box's merges and test runs (`GET /api/vltra/merges`, from `merge-queue`): read on mount,
 * every 15 s while the page shows (the minter polls GitHub every 10-15 s), and when it shows
 * again. Never while `merge-queue` is down (`503`); a failed read keeps the last value, which the
 * reading dims after a minute.
 */
export class GetMerges extends Query.Service<GetMerges>()('vltra/GetMerges', {
  success: MergesStatus,
  error: VltraDisconnected,
  staleTime: 0,
  refetchInterval: '15 seconds'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () => vltra.merges
    })
  )
}
