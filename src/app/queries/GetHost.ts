import { HostSummary } from '#domain/Vltra'
import { Effect } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * The host's load (`GET /api/vltra/host`): read on mount, every 10 s while the page shows (the
 * kernel's averages move by the second), and when it shows again. Never off Linux (`503`); a
 * failed read keeps the last value.
 */
export class GetHost extends Query.Service<GetHost>()('vltra/GetHost', {
  success: HostSummary,
  error: VltraDisconnected,
  staleTime: 0,
  refetchInterval: '10 seconds'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () => vltra.host
    })
  )
}
