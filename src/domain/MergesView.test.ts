import { describe, expect, it } from 'vitest'
import type { MergesItem } from './Merges.ts'
import {
  cleanTitle,
  itemFigures,
  itemTitle,
  metaParts,
  readingLabel,
  runnerParts,
  runnersFigure,
  slotParts,
  stageLegend,
  mergesFacts,
  mergesReading,
  mergesSections,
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
    expect(meta('magoz/o-o@48160447163')).toBe('o-o · main · testingafter #848 merged')
    expect(meta('magoz/o-o#813')).toBe('o-o · merge · next to merge, after #850')
    expect(meta('magoz/o-o@48160709001')).toBe('o-o · pr · waiting for a slot')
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

describe('stage squares', () => {
  it("in GitHub's order, same name and status as one, the skipped counted", () => {
    expect(stageLegend(item('magoz/o-o#850').run?.jobs ?? [])).toEqual({
      stages: [
        { key: 'quarantine-plan:done', name: 'quarantine-plan', status: 'done' },
        { key: 'static:running', name: 'static', status: 'running' },
        { key: 'unit:running', name: 'unit', status: 'running' },
        { key: 'db:running', name: 'db', status: 'running' },
        { key: 'e2e:running', name: 'e2e ×2', status: 'running' }
      ],
      skipped: 3
    })

    const deploying = stageLegend(item('magoz/o-o#849', failingMerges.items).run?.jobs ?? [])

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
      stageLegend([
        { name: 'unit', state: 'failure' },
        { name: 'db', state: 'cancelled' }
      ]).stages.map(stage => stage.status)
    ).toEqual(['failed', 'done'])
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

  it('RUNNERS: full and light runs of their caps, what waits for a slot', () => {
    const full = { used: 2, cap: 2 }
    const light = { used: 1, cap: 1 }

    expect(runnersFigure(full, light, waitingForSlot(busyMerges))).toEqual({
      figure: { value: '3', rest: ' of 3', bad: false },
      note: ' · 1 waiting for a slot'
    })
    expect(runnersFigure({ used: 1, cap: 2 }, { used: 0, cap: 1 }, 0).note).toBe(' · none waiting')
    expect(runnerParts({ used: 1, cap: 2 }, { used: 0, cap: 1 }).parts).toEqual([
      { key: 'full', value: 1, tone: 1 },
      { key: 'empty', value: 2, tone: 'empty' }
    ])
    expect(runnerParts(full, light).legend.map(entry => `${entry.name} ${entry.figure}`)).toEqual([
      'full 2/2',
      'light 1/1'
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
      idle: false,
      stale: false
    })
    expect(mergesReading(failingMerges, failingNow)).toMatchObject({
      running: 2,
      waiting: 0,
      failed: 2
    })
    expect(mergesReading(idleMerges, mergesNow)).toMatchObject({ idle: true })
    expect(mergesReading(busyMerges, mergesNow + 61_000).stale).toBe(true)

    expect(readingLabel(mergesReading(busyMerges, mergesNow))).toBe('Merges: 3 running, 2 waiting')
    expect(readingLabel(mergesReading(failingMerges, failingNow))).toBe(
      'Merges: 2 running, 0 waiting, 2 failed'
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
