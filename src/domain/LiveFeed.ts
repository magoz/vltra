import { Data, Schema } from 'effect'
import { applyChange } from './Board.ts'
import type { LiveVltra } from './Board.ts'
import { Launch, VltraConnection, VltraRow, WorktreeKind } from './Vltra.ts'
import type { VltraChange } from './Vltra.ts'

// How a page keeps its vltra live from `GET /api/vltra/events` (DESIGN.md "Clients"): what each
// `vltra.changed` event means, and how long to wait before reconnecting. Pure, so the client's
// stream and its tests read the same rules.

/** `LiveVltra` as a Schema: the client's live query holds it (and DevTools shows it). */
export const LiveVltraSchema = Schema.Struct({
  connection: VltraConnection,
  rows: Schema.ReadonlyMap(Schema.String, VltraRow),
  projects: Schema.ReadonlyMap(
    Schema.String,
    Schema.Struct({ name: Schema.String, directory: Schema.String })
  ),
  worktrees: Schema.ReadonlyMap(Schema.String, WorktreeKind),
  launches: Schema.Array(Launch)
})

/** What one event asks of the page: load the snapshot again, or show the change applied. */
export type LiveStep = Data.TaggedEnum<{
  Reload: { readonly why: 'connected' | 'no-snapshot' | 'unknown-project' }
  Applied: { readonly live: LiveVltra }
}>

export const LiveStep = Data.taggedEnum<LiveStep>()

/**
 * The first event of every connection (`initial`), any event before a snapshot, and a change
 * naming a project the page has not seen (its name is only in a snapshot) reload the snapshot, so
 * nothing falls between snapshot and stream; every other change applies in place.
 */
export const followChange = (live: LiveVltra | undefined, change: VltraChange): LiveStep => {
  if (change.initial) return LiveStep.Reload({ why: 'connected' })

  if (live === undefined) return LiveStep.Reload({ why: 'no-snapshot' })

  const applied = applyChange(live, change)

  return applied.stale
    ? LiveStep.Reload({ why: 'unknown-project' })
    : LiveStep.Applied({ live: applied.live })
}

/** 1s, 2s, 4s, ... capped at 30s between reconnect attempts (`attempt` counts from 0). */
export const reconnectDelay = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt)
