import { describe, expect, it } from '@effect/vitest'
import { Effect, Predicate, Schema } from 'effect'
import { fromSnapshot } from './Board.ts'
import { followChange, LiveStep, LiveVltraSchema, reconnectDelay } from './LiveFeed.ts'
import { countRows } from './SessionState.ts'
import { buildSnapshot } from '@/lib/data/vltra/snapshot'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import { emptySnapshot } from '@/lib/services/opencode/testing/fake-opencode'
import { fromSnapshot as modelFromSnapshot } from './VltraModel.ts'
import type { VltraChange, VltraConnection, VltraRow } from './Vltra.ts'

const connection: VltraConnection = { status: 'connected', since: baseTime, failures: 0 }

const now = baseTime + 60_000

const snapshot = buildSnapshot(
  modelFromSnapshot(
    {
      ...emptySnapshot,
      sessions: [sessionRecord('ses_a', { created: baseTime })],
      projects: [{ id: 'prj_vltra', name: 'vltra', directory: '/home/me/dev/repos/vltra' }]
    },
    baseTime
  ),
  { connection, webUrl, now }
)

const live = fromSnapshot(snapshot)

const rowA = (): VltraRow => {
  const row = live.rows.get('ses_a')

  if (row === undefined) throw new Error('missing ses_a')

  return row
}

const change = (fields: Partial<VltraChange>): VltraChange => ({
  initial: false,
  connection,
  counts: countRows(Array.from(live.rows.values()), now),
  rows: [],
  removed: [],
  ...fields
})

describe('following the event stream', () => {
  it('reloads the snapshot on the first event of every connection', () => {
    expect(followChange(live, change({ initial: true }))).toEqual(
      LiveStep.Reload({ why: 'connected' })
    )
  })

  it('reloads when no snapshot has loaded yet', () => {
    expect(followChange(undefined, change({ rows: [rowA()] }))).toEqual(
      LiveStep.Reload({ why: 'no-snapshot' })
    )
  })

  it('reloads when a change names a project the page has not seen', () => {
    const elsewhere = { ...rowA(), id: 'ses_b', projectID: 'prj_new' }

    expect(followChange(live, change({ rows: [elsewhere] }))).toEqual(
      LiveStep.Reload({ why: 'unknown-project' })
    )
  })

  it('applies any other change in place', () => {
    const step = followChange(
      live,
      change({
        rows: [{ ...rowA(), title: 'renamed' }],
        connection: { ...connection, failures: 2 }
      })
    )

    if (!Predicate.isTagged(step, 'Applied')) throw new Error('expected Applied')

    expect(step.live.rows.get('ses_a')?.title).toBe('renamed')
    expect(step.live.connection.failures).toBe(2)

    const removed = followChange(live, change({ removed: ['ses_a'] }))

    expect(Predicate.isTagged(removed, 'Applied') && removed.live.rows.size).toBe(0)
  })

  it('waits 1s, 2s, 4s… up to 30s between reconnects', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(reconnectDelay)).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000
    ])
  })

  it.effect('holds the live vltra as a Schema (the client query encodes it)', () =>
    Effect.gen(function* () {
      const encoded = yield* Schema.encodeUnknownEffect(LiveVltraSchema)(live)

      expect(yield* Schema.decodeUnknownEffect(LiveVltraSchema)(encoded)).toEqual(live)
    })
  )
})
