import { CiSummary } from '#domain/Ci'
import { Effect } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * The box's CI (`GET /api/vltra/ci`): read on mount, every 15 s while the page shows (the minter
 * polls GitHub every 10-15 s; the server shares one answer for 10 s), and when it shows again.
 * Never off the box (`503`); a failed read keeps the last value.
 */
export class GetCi extends Query.Service<GetCi>()('vltra/GetCi', {
  success: CiSummary,
  error: VltraDisconnected,
  staleTime: 0,
  refetchInterval: '15 seconds'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () => vltra.ci
    })
  )
}
