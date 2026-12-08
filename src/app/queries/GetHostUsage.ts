import { HostRange, HostUsage } from '#domain/Vltra'
import { Effect, Schema } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * Who uses the host and the graph of `range` (`GET /api/vltra/host/usage?range=`): only while the
 * host panel is open, every 10 s (the sampler's interval). `opened` counts the panel's opens, so
 * each open reads afresh rather than showing minutes-old commands.
 */
export class GetHostUsage extends Query.Service<GetHostUsage>()('vltra/GetHostUsage', {
  args: { range: HostRange, opened: Schema.Number },
  success: HostUsage,
  error: VltraDisconnected,
  staleTime: 0,
  refetchInterval: '10 seconds'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return ({ range }) => vltra.hostUsage(range)
    })
  )
}
