import { excerptText } from '#domain/VltraFormat'
import { Effect, Schema } from 'effect'
import { Query } from 'effect/ui'
import { Vltra, VltraDisconnected } from '../vltra/services/Vltra.ts'

/**
 * The latest answer of a finished run as one line of words (`excerptText`), for the phone's
 * needs-you cards (`GET /api/vltra/sessions/:id/summary?idle=`). A run's answer never changes, so
 * it is never stale and stays an hour unwatched (a card scrolled back shows it at once); `''`
 * without an answer. A failed read shows nothing; the next watch tries again.
 */
export class GetRunSummary extends Query.Service<GetRunSummary>()('vltra/GetRunSummary', {
  args: { sessionID: Schema.String, idle: Schema.Number },
  success: Schema.String,
  error: VltraDisconnected,
  staleTime: 'Infinity',
  idleTimeToLive: '1 hour'
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return ({ sessionID, idle }) =>
        Effect.map(vltra.runSummary(sessionID, idle), summary => excerptText(summary.answer ?? ''))
    })
  )
}
