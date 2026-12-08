import { UsageSummary } from '#domain/Vltra'
import { Effect } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * The subscription quotas (`GET /api/vltra/usage`): read on mount, every minute while the page
 * shows (the `usage` dashboard reads its providers every 5–10 minutes), and when it shows again. A
 * failed read keeps the last value (`AsyncResult.value`).
 */
export class GetUsage extends Query.Service<GetUsage>()('vltra/GetUsage', {
  success: UsageSummary,
  error: VltraDisconnected,
  staleTime: 0,
  refetchInterval: '1 minute'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () => vltra.usage
    })
  )
}
