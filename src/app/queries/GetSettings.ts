import { VltraSettings } from '#domain/Vltra'
import { Effect } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * The user's settings (shortcuts, the snooze wake time), one set for every device: read again each
 * time the page shows (always stale, so the host's visibility refetches it), as another device may
 * have changed them.
 */
export class GetSettings extends Query.Service<GetSettings>()('vltra/GetSettings', {
  success: VltraSettings,
  error: VltraDisconnected,
  staleTime: 0
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () => vltra.settings
    })
  )
}
