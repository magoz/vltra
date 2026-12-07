'use server'

import { Effect, Schema } from 'effect'
import { headers } from 'next/headers'
import { VltraActionValue, toActionResult } from '@/app/vltra-action-result'
import { requireSameOrigin } from '@/server/http/same-origin'
import { saveSettings, SaveSettingsInput } from '@/lib/data/vltra/settings'
import type { VltraSettings } from '@/lib/data/vltra/types'
import { runVltra } from '@/lib/runtime/vltra-runtime'

/** Save the settings (shortcuts, snooze wake time) for every device: what is kept. */
export const saveSettingsAction = async (
  input: SaveSettingsInput
): Promise<VltraActionValue<VltraSettings>> => {
  const requestHeaders = await headers()

  return await runVltra(
    Effect.gen(function* () {
      yield* requireSameOrigin(requestHeaders)

      const decoded = yield* Schema.decodeUnknownEffect(SaveSettingsInput)(input)

      return VltraActionValue.Success(yield* saveSettings(decoded))
    }).pipe(toActionResult('action.vltra.save-settings'))
  )
}
