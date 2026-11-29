import { describe, expect, it } from '@effect/vitest'
import { fromSnapshot } from '@/lib/data/vltra/model'
import type { VltraModel, TrackedSession } from '@/lib/data/vltra/model'
import { buildRows } from '@/lib/data/vltra/snapshot'
import {
  activeAt,
  countRows,
  highestPriority,
  isHandled,
  isQuiet,
  isReopened,
  isStuck,
  ownState,
  quietAfter,
  rollUpState
} from '@/lib/data/vltra/state'
import { baseTime, sessionRecord, trackedSession, webUrl } from '@/lib/data/vltra/testing/fixtures'
import { vltraStatePriority } from '@/lib/data/vltra/types'
import type { VltraRow, VltraState, Outcome, SessionRecord } from '@/lib/data/vltra/types'
import { emptySnapshot } from '@/lib/services/opencode/testing/fake-opencode'

/** Where Vltra's markers stand relative to the latest run (`idle = baseTime + 10`). */
type Marker =
  | 'never-ran'
  | 'none'
  | 'older-run'
  | 'this-run'
  | 'newer'
  | 'reopened'
  | 'reopened-older-run'
  | 'reopened-then-handled'

const markerFields = (marker: Marker): Partial<SessionRecord> => {
  switch (marker) {
    case 'never-ran':
      return {}
    case 'none':
      return { idle: baseTime + 10 }
    case 'older-run':
      return { idle: baseTime + 10, handled: baseTime + 5 }
    case 'this-run':
      return { idle: baseTime + 10, handled: baseTime + 10 }
    case 'newer':
      return { idle: baseTime + 10, handled: baseTime + 11 }
    case 'reopened':
      return { idle: baseTime + 10, reopened: baseTime + 10 }
    case 'reopened-older-run':
      return { idle: baseTime + 10, reopened: baseTime + 5 }
    case 'reopened-then-handled':
      return { idle: baseTime + 10, reopened: baseTime + 10, handled: baseTime + 10 }
  }
}

// The DESIGN.md table, written independently of the implementation's branch order.
// A gone folder makes the session handled unless I reopened its latest run, but never hides
// what OpenCode reports. The reopened marker means nothing while the folder exists. A running
// background script holds back what would be finished (working until it exits), nothing else.
const expected = (input: {
  readonly pending: number
  readonly running: boolean
  readonly marker: Marker
  readonly gone: boolean
  readonly shells: number
}): VltraState => {
  const candidates: Array<VltraState> = ['handled']

  if (input.pending > 0) candidates.push('blocked')

  if (input.running) candidates.push('working')

  const unhandled: ReadonlyArray<Marker> = ['none', 'older-run', 'reopened', 'reopened-older-run']

  if (input.gone ? input.marker === 'reopened' : unhandled.includes(input.marker)) {
    candidates.push(input.shells > 0 ? 'working' : 'finished')
  }

  return (
    candidates.toSorted(
      (left, right) => vltraStatePriority.indexOf(left) - vltraStatePriority.indexOf(right)
    )[0] ?? 'handled'
  )
}

describe('isHandled', () => {
  it('a session that never ran has nothing to handle', () => {
    expect(isHandled(sessionRecord('ses_1'))).toBe(true)
    expect(isHandled(sessionRecord('ses_1', { handled: 5 }))).toBe(true)
  })

  it('is run-scoped: handled while handled >= idle', () => {
    expect(isHandled(sessionRecord('ses_1', { idle: 10 }))).toBe(false)
    expect(isHandled(sessionRecord('ses_1', { idle: 10, handled: 9 }))).toBe(false)
    expect(isHandled(sessionRecord('ses_1', { idle: 10, handled: 10 }))).toBe(true)
    expect(isHandled(sessionRecord('ses_1', { idle: 10, handled: 11 }))).toBe(true)
  })

  it('ignores OpenCode viewed entirely', () => {
    expect(isHandled(sessionRecord('ses_1', { idle: 10, viewed: 10 }))).toBe(false)
  })
})

describe('isReopened', () => {
  it('is run-scoped: reopened while reopened >= idle and not handled since', () => {
    expect(isReopened(sessionRecord('ses_1', { reopened: 5 }))).toBe(false)
    expect(isReopened(sessionRecord('ses_1', { idle: 10, reopened: 9 }))).toBe(false)
    expect(isReopened(sessionRecord('ses_1', { idle: 10, reopened: 10 }))).toBe(true)
    expect(isReopened(sessionRecord('ses_1', { idle: 10, reopened: 10, handled: 10 }))).toBe(false)
  })
})

describe('ownState', () => {
  const outcomes: ReadonlyArray<Outcome | undefined> = [
    undefined,
    'succeeded',
    'failed',
    'interrupted'
  ]

  const markers: ReadonlyArray<Marker> = [
    'never-ran',
    'none',
    'older-run',
    'this-run',
    'newer',
    'reopened',
    'reopened-older-run',
    'reopened-then-handled'
  ]

  const cases = [0, 2].flatMap(pending =>
    [false, true].flatMap(running =>
      outcomes.flatMap(outcome =>
        markers.flatMap(marker =>
          [undefined, baseTime + 10].flatMap(viewed =>
            [false, true].flatMap(gone =>
              [0, 1].map(shells => ({ pending, running, outcome, marker, viewed, gone, shells }))
            )
          )
        )
      )
    )
  )

  it('covers every combination of pending, running, outcome, marker, viewed, gone and shells', () => {
    expect(cases).toHaveLength(1024)
  })

  it.each(cases)(
    'pending=$pending running=$running $outcome marker=$marker viewed=$viewed gone=$gone shells=$shells',
    input => {
      const info = sessionRecord('ses_1', {
        outcome: input.outcome,
        viewed: input.viewed,
        ...markerFields(input.marker)
      })

      expect(
        ownState(
          trackedSession(info, { running: input.running }),
          input.pending,
          input.gone,
          input.shells
        )
      ).toBe(expected(input))
    }
  )

  it('names the headline transitions', () => {
    const ended = sessionRecord('ses_1', { idle: 10, outcome: 'succeeded' })

    expect(ownState(trackedSession(ended), 1, false)).toBe('blocked')
    expect(ownState(trackedSession(ended, { running: true }), 0, false)).toBe('working')
    expect(ownState(trackedSession(ended), 0, false)).toBe('finished')
    expect(ownState(trackedSession({ ...ended, outcome: 'failed' }), 0, false)).toBe('finished')
    expect(ownState(trackedSession({ ...ended, handled: 10 }), 0, false)).toBe('handled')
    expect(ownState(trackedSession(sessionRecord('ses_1')), 0, false)).toBe('handled')
  })

  it('a run that ended waiting on a background script works until the script exits', () => {
    const ended = sessionRecord('ses_1', { idle: 10, outcome: 'succeeded' })

    expect(ownState(trackedSession(ended), 0, false, 1)).toBe('working')
    expect(ownState(trackedSession(ended), 1, false, 1)).toBe('blocked')
    // A script left running after I handled the run (a dev server) does not bring it back.
    expect(ownState(trackedSession({ ...ended, handled: 10 }), 0, false, 1)).toBe('handled')
  })

  it('a pending request is never handled away', () => {
    const handled = trackedSession(sessionRecord('ses_1', { idle: 10, handled: 10 }))

    expect(ownState(handled, 1, false)).toBe('blocked')
    expect(ownState(handled, 1, true)).toBe('blocked')
  })

  it('a session whose folder is gone is handled unless OpenCode reports it blocked or working', () => {
    const ended = sessionRecord('ses_1', { idle: 10, outcome: 'failed' })

    expect(ownState(trackedSession(ended), 0, true)).toBe('handled')
    expect(ownState(trackedSession(ended), 2, true)).toBe('blocked')
    expect(ownState(trackedSession(ended, { running: true }), 0, true)).toBe('working')
    expect(ownState(trackedSession({ ...ended, reopened: 10 }), 0, true)).toBe('finished')
  })
})

describe('folder gone in rows', () => {
  const gone = '/tmp/tmp.gone'

  const rowsOf = (sessions: ReadonlyArray<SessionRecord>, running: ReadonlyArray<string> = []) =>
    buildRows(
      fromSnapshot(
        { ...emptySnapshot, sessions, running },
        baseTime,
        new Map([
          [gone, true],
          ['/home/me/dev/repos/vltra', false]
        ])
      ),
      webUrl
    )

  it('flags the row and its children, and counts it as handled', () => {
    const rows = rowsOf([
      sessionRecord('ses_root', { directory: gone, idle: baseTime, outcome: 'succeeded' }),
      sessionRecord('ses_child', {
        parentID: 'ses_root',
        directory: gone,
        idle: baseTime,
        outcome: 'succeeded'
      }),
      sessionRecord('ses_here', { idle: baseTime, outcome: 'succeeded' })
    ])

    expect(rows.map(row => [row.id, row.state, row.gone])).toEqual([
      ['ses_here', 'finished', false],
      ['ses_root', 'handled', true]
    ])
    expect(rows[1]?.children.map(child => [child.id, child.ownState, child.gone])).toEqual([
      ['ses_child', 'handled', true]
    ])
    expect(countRows(rows, baseTime)).toMatchObject({ finished: 1, handled: 1 })
  })

  it('does not propagate: a parent keeps its own state above a gone subagent', () => {
    const [row] = rowsOf([
      sessionRecord('ses_root', { idle: baseTime, outcome: 'succeeded' }),
      sessionRecord('ses_child', { parentID: 'ses_root', directory: gone, idle: baseTime })
    ])

    expect(row).toMatchObject({ id: 'ses_root', state: 'finished', gone: false })
  })

  it('a running subagent in a gone folder still makes its parent working', () => {
    const [row] = rowsOf(
      [
        sessionRecord('ses_root', { directory: gone, idle: baseTime }),
        sessionRecord('ses_child', { parentID: 'ses_root', directory: gone })
      ],
      ['ses_child']
    )

    expect(row).toMatchObject({ ownState: 'handled', state: 'working', gone: true })
  })
})

describe('priority and roll-up', () => {
  it('orders blocked > working > finished > handled', () => {
    expect(highestPriority(['handled', 'finished', 'working', 'blocked'])).toBe('blocked')
    expect(highestPriority(['handled', 'finished', 'working'])).toBe('working')
    expect(highestPriority(['handled', 'finished'])).toBe('finished')
    expect(highestPriority([])).toBe('handled')
  })

  const own: ReadonlyArray<VltraState> = vltraStatePriority

  it.each(own)('a %s parent becomes blocked when any descendant is blocked', state => {
    expect(rollUpState(state, ['handled', 'blocked'])).toBe('blocked')
  })

  it.each(own)('a %s parent is at least working when any descendant works', state => {
    expect(rollUpState(state, ['working'])).toBe(highestPriority([state, 'working']))
  })

  it.each(own)('descendant finished/handled runs do not change a %s parent', state => {
    expect(rollUpState(state, ['finished', 'handled'])).toBe(state)
  })
})

describe('activeAt (ordering, never time.updated)', () => {
  const info = sessionRecord('ses_1', { created: baseTime, idle: baseTime + 50 })

  it('is the end of the latest run, else creation, while not running', () => {
    expect(activeAt(trackedSession(info))).toBe(baseTime + 50)
    expect(activeAt(trackedSession(sessionRecord('ses_1')))).toBe(baseTime)
  })

  it('is the latest start or activity while running', () => {
    expect(
      activeAt(
        trackedSession(info, { running: true, startedAt: baseTime + 60, activityAt: baseTime + 90 })
      )
    ).toBe(baseTime + 90)

    expect(activeAt(trackedSession(info, { running: true, startedAt: baseTime + 60 }))).toBe(
      baseTime + 60
    )

    expect(activeAt(trackedSession(info, { running: true }))).toBe(baseTime + 50)
  })
})

describe('stuck (retrying or quiet working rows)', () => {
  const now = baseTime + 60 * 60 * 1000

  const model = (sessions: ReadonlyArray<TrackedSession>): VltraModel => ({
    ...fromSnapshot(emptySnapshot, baseTime),
    sessions: new Map(sessions.map(session => [session.info.id, session] as const))
  })

  const rowOf = (sessions: ReadonlyArray<TrackedSession>, id = 'ses_root'): VltraRow => {
    const row = buildRows(model(sessions), webUrl).find(item => item.id === id)

    if (row === undefined) throw new Error(`no row ${id}`)

    return row
  }

  const root = sessionRecord('ses_root')
  const child = sessionRecord('ses_child', { parentID: 'ses_root' })

  it('a working row active within the threshold is not stuck', () => {
    const row = rowOf([trackedSession(root, { running: true, activityAt: now - quietAfter + 1 })])

    expect(isQuiet(row, now)).toBe(false)
    expect(isStuck(row, now)).toBe(false)
  })

  it('a working row quiet for the threshold is stuck', () => {
    const row = rowOf([trackedSession(root, { running: true, activityAt: now - quietAfter })])

    expect(isQuiet(row, now)).toBe(true)
    expect(isStuck(row, now)).toBe(true)
  })

  it('a waiting parent is not quiet while a running subagent is active', () => {
    const row = rowOf([
      trackedSession(root, { running: true, activityAt: now - 2 * quietAfter }),
      trackedSession(child, { running: true, activityAt: now - 1000 })
    ])

    expect(isStuck(row, now)).toBe(false)
  })

  it('a scheduled retry anywhere in the running subtree is stuck', () => {
    const retry = { attempt: 3, at: now + 1000, message: 'rate limited' }

    const row = rowOf([
      trackedSession(root, { running: true, activityAt: now }),
      trackedSession(child, { running: true, activityAt: now, retry })
    ])

    expect(isStuck(row, now)).toBe(true)
  })

  it('blocked, finished and handled rows are never stuck', () => {
    const finished = rowOf([trackedSession(sessionRecord('ses_root', { idle: baseTime }))])

    expect(finished.state).toBe('finished')
    expect(isStuck(finished, now)).toBe(false)
  })

  it('counts root rows by state; stuck overlaps working', () => {
    const rows = [
      rowOf([trackedSession(root, { running: true, activityAt: now - quietAfter })]),
      rowOf([trackedSession(sessionRecord('ses_a'), { running: true, activityAt: now })], 'ses_a'),
      rowOf([trackedSession(sessionRecord('ses_b', { idle: baseTime }))], 'ses_b'),
      rowOf([trackedSession(sessionRecord('ses_c'))], 'ses_c')
    ]

    expect(countRows(rows, now)).toEqual({
      blocked: 0,
      finished: 1,
      snoozed: 0,
      working: 2,
      stuck: 1,
      waiting: 0,
      subagents: 0,
      handled: 1
    })
  })

  it('counts running subagents at any depth, not the idle ones', () => {
    const grandchild = sessionRecord('ses_grand', { parentID: 'ses_child' })
    const idle = sessionRecord('ses_idle', { parentID: 'ses_root', idle: baseTime })

    const row = rowOf([
      trackedSession(root, { running: true, activityAt: now }),
      trackedSession(child, { running: true, activityAt: now }),
      trackedSession(grandchild, { running: true, activityAt: now }),
      trackedSession(idle)
    ])

    expect(countRows([row], now)).toMatchObject({ working: 1, subagents: 2 })
  })
})
