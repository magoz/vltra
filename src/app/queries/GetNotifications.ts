import { PushSettings } from '#domain/Vltra'
import { Effect } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * The server's push key and every device it pushes to (`GET /api/vltra/notifications`), for
 * Settings: read when it opens, and again after each change (Turn on, Turn off, Remove).
 */
export class GetNotifications extends Query.Service<GetNotifications>()('vltra/GetNotifications', {
  success: PushSettings,
  error: VltraDisconnected,
  staleTime: 0
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () => vltra.notifications
    })
  )
}
