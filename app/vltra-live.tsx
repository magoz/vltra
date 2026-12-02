import { Effect } from 'effect'
import { headers } from 'next/headers'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { isPhoneRequest } from '@/app/phone-request'
import { VltraDashboard } from '@/app/vltra-dashboard'
import { loadSettings } from '@/lib/data/vltra/settings'
import { VltraStore } from '@/lib/data/vltra/store'
import { buildId } from '@/lib/runtime/build-id'
import { runVltra } from '@/lib/runtime/vltra-runtime'

/**
 * Request-fresh seed for the live dashboard: the watcher's current snapshot, rendered on the
 * server around the current page, then kept live in the browser from `GET /api/vltra/events`;
 * the user's settings (shortcuts, wake time), so the first keys are already theirs; `build` lets
 * the page notice a deploy; `phone`, the request's guess at the phone layout, so a phone renders
 * its own from the first paint (`use-phone-layout.tsx`).
 */
export async function VltraLive({ children }: { readonly children: ReactNode }) {
  await connection()

  const { snapshot, settings } = await runVltra(
    Effect.all({
      snapshot: Effect.flatMap(VltraStore, store => store.snapshot),
      settings: loadSettings
    }).pipe(Effect.withSpan('page.vltra.live'))
  )

  return (
    <VltraDashboard
      initial={snapshot}
      settings={settings}
      build={await buildId()}
      phone={isPhoneRequest(await headers())}
    >
      {children}
    </VltraDashboard>
  )
}
