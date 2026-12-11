import { describe, expect, it } from 'vitest'
import type { MergesItem, MergesRun } from './Merges.ts'
import {
  cleanTitle,
  itemFigures,
  itemTitle,
  metaParts,
  readingLabel,
  runnerClasses,
  runnerParts,
  runnersFigure,
  slotParts,
  stageLegend,
  mergesFacts,
  mergesReading,
  historyNote,
  isStageJob,
  runCompleted,
  runEnded,
  isAlarming,
  listenerWarnings,
  mergesSections,
  stateText,
  stuckHint,
  minterNote,
  unreadableNote,
  waitingForSlot
} from './MergesView.ts'
import {
  busyMerges,
  failingNow,
  failingMerges,
  idleMerges,
  mergesNow
} from './testing/MergesFixtures.ts'

const minute = 60_000

const item = (key: string, items: ReadonlyArray<MergesItem> = busyMerges.items) => {
  const found = items.find(entry => entry.key === key)

  if (found === undefined) throw new Error(`no item ${key}`)

  return found
}

const run = (key: string, items: ReadonlyArray<MergesItem> = busyMerges.items) => {
  const found = item(key, items).run

  if (found === undefined) throw new Error(`no run on ${key}`)

  return found
}

describe('titles', () => {
  it('drops the conventional-commit prefix and the squash number, keeps the rest', () => {
    expect(cleanTitle('fix(apps): kit lows from #808: digest')).toBe('kit lows from #808: digest')
    expect(cleanTitle('feat!: one queue')).toBe('one queue')
    expect(cleanTitle('test(schedules): zones (#848)')).toBe('zones')
    expect(cleanTitle('Reminders PR 1: Web Push core and keys')).toBe(
      'Reminders PR 1: Web Push core and keys'
    )
  })

  it("names an item by its PR, or as main's", () => {
    expect(itemTitle(item('magoz/o-o#850'))).toBe(
      '#850 kit lows from #808: digest over the imported kit module'
    )
    expect(itemTitle(item('magoz/o-o@48160447163'))).toBe(
      "main · no zone's wall date goes back across an offset change"
    )
    expect(itemTitle(item('magoz/prata@48160607302'))).toBe(
      '#50 Reminders PR 1: Web Push core and keys'
    )
  })
})

describe('the one list', () => {
  it('groups what runs; WAITING; MERGED in the last hour, newest first, three then more', () => {
    const sections = mergesSections(busyMerges, mergesNow)

    expect(sections.groups.map(entry => entry.key)).toEqual([
      'magoz/o-o#850',
      'magoz/prata@48160607302',
      'magoz/o-o@48160447163'
    ])
    expect(sections.waiting.map(entry => entry.key)).toEqual([
      'magoz/o-o#813',
      'magoz/o-o@48160709001'
    ])
    expect(sections.merged.map(entry => entry.pr)).toEqual([848, 847, 849])
    expect(sections).toMatchObject({ mergedCount: 5, more: 2 })
    // An hour later every merge has left the section.
    expect(mergesSections(busyMerges, mergesNow + 60 * minute).mergedCount).toBe(0)
  })

  it('what merges on top, what waits next, what failed and merged at the bottom', () => {
    const sections = mergesSections(failingMerges, failingNow)

    expect(sections.groups.map(entry => entry.pr)).toEqual([849, 847])
    // Newest first.
    expect(sections.failed.map(entry => entry.pr)).toEqual([848, 850])
    expect(sections.merged.map(entry => entry.pr)).toEqual([829, 789])
    // Failed items are not in the groups or WAITING.
    expect(mergesSections(busyMerges, mergesNow).failed).toEqual([])
  })
})

describe('meta lines', () => {
  it('repo · kind · state, then what follows', () => {
    const meta = (key: string, items = busyMerges.items, now = mergesNow) =>
      Object.values(metaParts(item(key, items), now))
        .filter(Boolean)
        .join('')

    expect(meta('magoz/o-o#850')).toBe('o-o · merge · testingthen checks › land › deploy › smoke')
    expect(meta('magoz/prata@48160607302')).toBe('prata · pr · testing')
    expect(meta('magoz/o-o@48160447163')).toBe(
      'o-o · main · smoke-testingdev-smoke · after #848 merged'
    )
    expect(meta('magoz/o-o#813')).toBe('o-o · merge · next to merge, after #850')
    expect(meta('magoz/o-o@48160709001')).toBe('o-o · pr · waiting for a slotfast')
    expect(meta('magoz/o-o#850', failingMerges.items, failingNow)).toBe(
      'o-o · merge · failed at prepare: merge conflict18s ago'
    )
    expect(meta('magoz/o-o#849', failingMerges.items, failingNow)).toBe(
      'o-o · merge · deploying2 jobs still queued'
    )
    expect(meta('magoz/o-o#847', failingMerges.items, failingNow)).toBe(
      'o-o · merge · starting its teststhen checks › land › deploy › smoke'
    )
  })
})

describe('required checks', () => {
  it("waiting for the base's other required checks: merging, each check with its state", () => {
    const base = item('magoz/o-o#850')

    const waiting: MergesItem = {
      ...base,
      state: 'waiting-required',
      requiredChecks: [
        { name: 'districts-release', state: 'pending' },
        { name: 'lint', state: 'success' }
      ]
    }

    expect(Object.values(metaParts(waiting, mergesNow)).filter(Boolean).join('')).toBe(
      'o-o · merge · waiting for districts-release (pending), lint (success)then land › deploy › smoke'
    )
    // Before merge-queue sends their states.
    expect(stateText({ ...waiting, requiredChecks: undefined })).toBe('waiting for required checks')
    // Merging, past its gate run.
    expect(
      mergesSections({ ...busyMerges, items: [waiting] }, mergesNow).groups.map(
        entry => entry.state
      )
    ).toEqual(['waiting-required'])
    expect(runEnded(waiting)).toBe(true)
  })
})

describe('stage squares', () => {
  it("in GitHub's order, same name and status as one, the skipped counted", () => {
    expect(stageLegend(run('magoz/o-o#850'))).toEqual({
      stages: [
        { key: 'quarantine-plan:done', name: 'quarantine-plan', status: 'done' },
        { key: 'static:running', name: 'static', status: 'running' },
        { key: 'unit:running', name: 'unit', status: 'running' },
        { key: 'db:running', name: 'db', status: 'running' },
        { key: 'e2e:running', name: 'e2e ×2', status: 'running' }
      ],
      skipped: 3,
      notRun: 0
    })

    const deploying = stageLegend(run('magoz/o-o#849', failingMerges.items))

    expect(deploying.stages.map(stage => `${stage.name} ${stage.status}`)).toEqual([
      'quarantine-plan done',
      'static done',
      'unit done',
      'db done',
      'e2e ×2 done',
      'test done',
      'e2e waiting',
      'test-history waiting'
    ])
    expect(
      stageLegend({
        jobs: [
          { name: 'unit', state: 'failure' },
          { name: 'db', state: 'cancelled' }
        ]
      }).stages.map(stage => stage.status)
    ).toEqual(['failed', 'done'])
  })

  const verify = [
    'quarantine-plan',
    'static',
    'unit (…)',
    'e2e (…)',
    'test',
    'reusable',
    'deploy-production'
  ]

  const legend = (jobs: MergesRun['jobs']) =>
    stageLegend({ jobs, stages: verify }).stages.map(stage => `${stage.name} ${stage.status}`)

  it("a waiting run's stages from its workflow file, before GitHub lists its jobs", () => {
    expect(legend([])).toEqual([
      'quarantine-plan waiting',
      'static waiting',
      'unit waiting',
      'e2e waiting',
      'test waiting',
      'reusable waiting',
      'deploy-production waiting'
    ])
    // The busy fixture's run waiting for a slot: its stages, faint, as v6 drew them.
    expect(stageLegend(run('magoz/o-o@48160709001')).stages.map(stage => stage.name)).toEqual([
      'fast-static',
      'fast-unit',
      'fast-db'
    ])
  })

  it('a running run: each stage its jobs (a matrix, a called workflow), the rest not started', () => {
    expect(
      legend([
        { name: 'quarantine-plan', state: 'success' },
        { name: 'static', state: 'success' },
        { name: 'unit (1/2)', state: 'running' },
        { name: 'unit (2/2)', state: 'success' },
        { name: 'reusable / lint', state: 'queued' },
        { name: 'models', state: 'running' }
      ])
    ).toEqual([
      'quarantine-plan done',
      'static done',
      'unit running',
      'unit done',
      'e2e waiting',
      'test waiting',
      'reusable waiting',
      'deploy-production waiting',
      // A job of no stage (a file read before it was added) comes after.
      'models running'
    ])
  })

  it('once its item says the run ended, a stage no job is did not run: counted, not drawn', () => {
    const finished: MergesRun['jobs'] = [
      { name: 'quarantine-plan', state: 'success' },
      { name: 'static', state: 'success' },
      { name: 'unit (1/1)', state: 'success' },
      { name: 'e2e (1/1)', state: 'skipped' },
      { name: 'test', state: 'success' },
      { name: 'reusable / lint', state: 'success' }
    ]

    const result = stageLegend({ jobs: finished, stages: verify }, true)

    expect(result.stages.map(stage => stage.name)).toEqual([
      'quarantine-plan',
      'static',
      'unit',
      'test',
      'reusable'
    ])
    expect(result).toMatchObject({ skipped: 1, notRun: 1 })

    // Every box job finished, the run not said to have ended (a hosted job may still run): an
    // outline, not run.
    const going = stageLegend({ jobs: finished, stages: verify })

    expect(going.notRun).toBe(0)
    expect(going.stages.at(-1)).toMatchObject({ name: 'deploy-production', status: 'waiting' })
  })

  it("a merge's run has ended past its gate run, no other item's", () => {
    expect(runEnded({ kind: 'merge', state: 'checking' })).toBe(true)
    expect(runEnded({ kind: 'merge', state: 'deploying' })).toBe(true)
    expect(runEnded({ kind: 'merge', state: 'testing' })).toBe(false)
    expect(runEnded({ kind: 'main', state: 'smoke-testing' })).toBe(false)
    expect(runEnded({ kind: 'pr', state: 'testing' })).toBe(false)
  })

  it('a stage named by an expression alone takes only what the named stages leave', () => {
    expect(
      stageLegend({
        jobs: [
          { name: 'lint', state: 'running' },
          { name: 'static', state: 'success' },
          { name: 'unit (1/2)', state: 'running' }
        ],
        stages: ['…', 'static', 'unit (…)']
      }).stages.map(stage => `${stage.name} ${stage.status}`)
    ).toEqual(['lint running', 'static done', 'unit running'])
  })

  it("folds not run once GitHub says the run completed, else when its merge's state says so", () => {
    const merge = item('magoz/o-o#850')

    const withRun = (status: string | undefined, state: MergesItem['state']) => ({
      ...merge,
      state,
      run: { id: 1, class: 'full', admitted: true, jobs: [], status }
    })

    expect(runCompleted(withRun('completed', 'testing'))).toBe(true)
    expect(runCompleted(withRun('in_progress', 'deploying'))).toBe(false)
    // Before merge-queue#21, or not read yet: the merge's state.
    expect(runCompleted(withRun(undefined, 'deploying'))).toBe(true)
    expect(runCompleted(withRun(undefined, 'testing'))).toBe(false)
  })

  it('matches a stage by name, a matrix by its `…`, a called workflow by its prefix', () => {
    expect(isStageJob('unit (…)', 'unit (2/3)')).toBe(true)
    expect(isStageJob('unit (…)', 'unit')).toBe(false)
    expect(isStageJob('e2e (…, …)', 'e2e (chromium, 1/2)')).toBe(true)
    expect(isStageJob('static', 'static')).toBe(true)
    expect(isStageJob('static', 'static-extra')).toBe(false)
    expect(isStageJob('reusable', 'reusable / lint')).toBe(true)
    expect(isStageJob('a.b', 'axb')).toBe(false)
  })
})

describe('stuck', () => {
  it("a gate run the box never picked up: WAITING's order, red, what to do, merge-queue's note", () => {
    const stuck = item('magoz/o-o#855', failingMerges.items)
    const sections = mergesSections(failingMerges, failingNow)

    expect(sections.waiting.map(entry => entry.pr)).toEqual([855])
    expect(stateText(stuck)).toBe('stuck')
    expect(stuckHint).toBe('not picked up by box: cancel and queue again')
    expect(historyNote(stuck, failingNow)).toBe(
      'gate run 48379123023 not picked up by box in 10 min: cancel it and queue it again · 2m ago'
    )
  })
})

describe('the box listener', () => {
  const stopped = { state: 'stopped', at: mergesNow - 3 * minute }

  it('a stopped listener: a warning, since its last write; red only while a merge waits', () => {
    expect(listenerWarnings(busyMerges, mergesNow)).toEqual([])
    expect(listenerWarnings({ listener: { state: 'running', at: mergesNow } }, mergesNow)).toEqual(
      []
    )
    expect(listenerWarnings({ listener: stopped }, mergesNow)).toEqual([
      'box listener stopped 3m ago: merges wait'
    ])

    // #813 waits to merge: blocked, red, said.
    const blocked = mergesReading({ ...busyMerges, listener: stopped }, mergesNow)

    expect(blocked).toMatchObject({ failed: 0, listenerStopped: true })
    expect(isAlarming(blocked)).toBe(true)
    expect(readingLabel(blocked)).toBe('Merges: 3 running, 2 waiting, box listener stopped')

    // No merge waiting (a pull request's run waits for a slot only): a warning, not red.
    const quiet = mergesReading(
      {
        ...busyMerges,
        listener: stopped,
        items: busyMerges.items.filter(entry => entry.key !== 'magoz/o-o#813')
      },
      mergesNow
    )

    expect(quiet.listenerStopped).toBe(false)
    expect(isAlarming(quiet)).toBe(false)
  })

  it('a merge starting (its gate run dispatched, never picked up) is blocked too: red', () => {
    const starting = mergesReading(
      {
        ...busyMerges,
        listener: stopped,
        items: busyMerges.items.map((entry): MergesItem =>
          entry.key === 'magoz/o-o#813' ? { ...entry, state: 'starting' } : entry
        )
      },
      mergesNow
    )

    expect(starting.listenerStopped).toBe(true)
    expect(isAlarming(starting)).toBe(true)
  })

  it('a repository the running listener left out: a warning each, with why (merge-queue#32)', () => {
    expect(
      listenerWarnings(
        {
          listener: {
            state: 'running',
            at: mergesNow,
            skipped: [
              { repo: 'magoz/eat', why: 'scale set eat-gate: not found (404 Not Found)' },
              { repo: 'magoz/prata', why: 'no runner group' }
            ]
          }
        },
        mergesNow
      )
    ).toEqual([
      'box left eat out: scale set eat-gate: not found (404 Not Found)',
      'box left prata out: no runner group'
    ])
    // A stopped listener's last list no longer holds: only the stopped line.
    expect(
      listenerWarnings(
        {
          listener: {
            state: 'stopped',
            at: mergesNow - 3 * minute,
            skipped: [{ repo: 'magoz/eat', why: 'not found' }]
          }
        },
        mergesNow
      )
    ).toEqual(['box listener stopped 3m ago: merges wait'])
    // Left out, not stopped: the reading stays as it is.
    expect(
      mergesReading(
        {
          ...busyMerges,
          listener: {
            state: 'running',
            at: mergesNow,
            skipped: [{ repo: 'magoz/eat', why: 'not found' }]
          }
        },
        mergesNow
      ).listenerStopped
    ).toBe(false)
  })
})

describe('history', () => {
  it('a requeued merge says how it came back; a failed one its last event', () => {
    expect(historyNote(item('magoz/o-o#847', failingMerges.items), failingNow)).toBe(
      'queued (normal) again after failed at gate: GitHub 404 · 7m ago'
    )
    expect(
      historyNote(
        {
          ...item('magoz/o-o#848', failingMerges.items),
          history: [
            { at: failingNow - 9 * minute, what: 'queued (normal)' },
            { at: failingNow - 8000, what: 'failed at gate: run gone (404)' }
          ]
        },
        failingNow
      )
    ).toBe('failed at gate: run gone (404) · 8s ago')
    // Neither failed nor requeued: nothing; no history (an older entry): nothing.
    expect(historyNote(item('magoz/o-o#850'), mergesNow)).toBeUndefined()
    expect(historyNote(item('magoz/o-o#849', failingMerges.items), failingNow)).toBeUndefined()
  })
})

describe('figures', () => {
  it('slots running, done of those not skipped, age; age only without a run', () => {
    expect(itemFigures(item('magoz/o-o#850'), mergesNow)).toEqual({
      slots: '5',
      done: '1/6',
      age: '4m'
    })
    expect(itemFigures(item('magoz/prata@48160607302'), mergesNow)).toEqual({
      slots: '2',
      done: '4/7',
      age: '3m'
    })
    expect(itemFigures(item('magoz/o-o#813'), mergesNow)).toEqual({
      slots: undefined,
      done: undefined,
      age: '13m'
    })
    // Waiting for a slot: no job yet.
    expect(itemFigures(item('magoz/o-o@48160709001'), mergesNow).slots).toBeUndefined()
  })
})

describe('the bar blocks', () => {
  it('SLOTS by run, largest first, the free slots after', () => {
    const { parts, legend } = slotParts(busyMerges, { used: 8, cap: 16 })

    expect(parts.map(part => [part.key, part.value, part.tone])).toEqual([
      ['magoz/o-o#850', 5, 1],
      ['magoz/prata@48160607302', 2, 2],
      ['magoz/o-o@48160447163', 1, 3],
      ['empty', 8, 'empty']
    ])
    expect(legend.map(entry => `${entry.name} ${entry.value}`)).toEqual([
      'o-o #850 5',
      'prata #50 2',
      'o-o main 1'
    ])
  })

  it("RUNNERS: the minter's full and light runs of their caps, what waits for a slot", () => {
    const classes = runnerClasses({ full: { used: 2, cap: 2 }, light: { used: 1, cap: 1 } })

    expect(classes).toBeDefined()
    expect(runnersFigure(classes ?? [], waitingForSlot(busyMerges))).toEqual({
      figure: { value: '3', rest: ' of 3', bad: false },
      note: ' · 1 waiting for a slot'
    })
    expect(runnerParts(classes ?? []).legend.map(entry => `${entry.name} ${entry.figure}`)).toEqual(
      ['full 2/2', 'light 1/1']
    )

    const half = runnerClasses({ full: { used: 1, cap: 2 }, light: { used: 0, cap: 1 } }) ?? []

    expect(runnersFigure(half, 0).note).toBe(' · none waiting')
    expect(runnerParts(half).parts).toEqual([
      { key: 'full', value: 1, tone: 1 },
      { key: 'empty', value: 2, tone: 'empty' }
    ])
    // Neither the minter's caps nor the listener's budgets: no RUNNERS.
    expect(runnerClasses({ full: { used: 0, cap: 1 } })).toBeUndefined()
  })

  it("RUNNERS: the listener's budgets once read, not the minter's caps (merge-queue#36)", () => {
    const classes =
      runnerClasses({
        // The minter with no slots: its caps say nothing of the box.
        full: { used: 0, cap: 1 },
        light: { used: 0, cap: 1 },
        budgets: {
          heavy: { used: 5, cap: 11 },
          reserve: 6,
          light: { used: 2, cap: 3 },
          tail: { used: 0, cap: 2 }
        }
      }) ?? []

    expect(runnersFigure(classes, 1).figure).toEqual({ value: '7', rest: ' of 16', bad: false })
    expect(runnerParts(classes).parts).toEqual([
      { key: 'heavy', value: 5, tone: 1 },
      { key: 'light', value: 2, tone: 2 },
      { key: 'empty', value: 9, tone: 'empty' }
    ])
    // Heavy's gate reserve said in its legend.
    expect(runnerParts(classes).legend.map(entry => `${entry.name} ${entry.figure}`)).toEqual([
      'heavy 5/11 (reserve 6)',
      'light 2/3',
      'tail 0/2'
    ])
  })
})

describe('the header', () => {
  it("facts: the repos with something going, this hour's merges; idle", () => {
    expect(mergesFacts(busyMerges, mergesNow)).toBe('o-o · prata · 5 merged this hour')
    expect(mergesFacts(failingMerges, failingNow)).toBe('o-o · 2 merged this hour')
    expect(mergesFacts(idleMerges, mergesNow)).toBe('idle')
  })

  it('reading: running, waiting, the merges and main that failed; idle; stale past a minute', () => {
    expect(mergesReading(busyMerges, mergesNow)).toEqual({
      running: 3,
      waiting: 2,
      failed: 0,
      listenerStopped: false,
      idle: false,
      stale: false
    })
    expect(mergesReading(failingMerges, failingNow)).toMatchObject({
      running: 2,
      waiting: 0,
      // Two failed merges and one stuck gate run (it waits in WAITING, but needs a hand).
      failed: 3
    })
    expect(mergesReading(idleMerges, mergesNow)).toMatchObject({ idle: true })
    expect(mergesReading(busyMerges, mergesNow + 61_000).stale).toBe(true)

    expect(readingLabel(mergesReading(busyMerges, mergesNow))).toBe('Merges: 3 running, 2 waiting')
    expect(readingLabel(mergesReading(failingMerges, failingNow))).toBe(
      'Merges: 2 running, 0 waiting, 3 failed'
    )
    expect(readingLabel(mergesReading(idleMerges, mergesNow + 2 * minute))).toBe(
      'Merges: idle, no fresh read for over a minute'
    )
  })

  it("a pull request's failed run is not a failure of the reading's", () => {
    const failedPr: MergesItem = { ...item('magoz/prata@48160607302'), state: 'failed' }

    expect(mergesReading({ ...idleMerges, items: [failedPr] }, mergesNow)).toMatchObject({
      running: 0,
      failed: 0
    })
  })
})

describe('quiet lines', () => {
  it('says when the box stopped polling or its last poll is old, unless every slot is busy', () => {
    const at = mergesNow

    const polled = (minter: string, ago: number | undefined) =>
      minterNote({
        ...busyMerges,
        at,
        minter,
        polledAt: ago === undefined ? undefined : at - ago
      })

    expect(polled('polling', 10_000)).toBeUndefined()
    expect(polled('polling', 3 * minute)).toBe('box last polled 3m ago')
    expect(polled('busy', 3 * minute)).toBeUndefined()
    // Every slot the listener's (merge-queue#36): the minter polls for nothing.
    expect(polled('no-slots', 3 * minute)).toBeUndefined()
    expect(polled('no-slots', undefined)).toBeUndefined()
    expect(polled('stopped', 10_000)).toBe('box last polled 10s ago')
    expect(polled('stopped', undefined)).toBe('box not polling')
    // No minter: no queue, nothing to say.
    expect(minterNote({ ...busyMerges, minter: undefined })).toBeUndefined()
  })

  it('counts what merge-queue sent that could not be read', () => {
    expect(unreadableNote(busyMerges)).toBeUndefined()
    expect(unreadableNote({ ...busyMerges, unreadable: 1 })).toBe('1 item unreadable, left out')
    expect(unreadableNote({ ...busyMerges, unreadable: 3 })).toBe('3 items unreadable, left out')
  })
})
