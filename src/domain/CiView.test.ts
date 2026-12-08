import { describe, expect, it } from 'vitest'
import {
  boxLine,
  ciReading,
  gateStateText,
  isPressed,
  jobLabel,
  pressureWindows,
  queueView,
  readingLabel,
  runElapsed,
  runPlace,
  runTitle,
  spanText,
  staleText
} from './CiView.ts'
import { busyCi, ciNow, quietCi } from './testing/CiFixtures.ts'

const minute = 60_000

describe('the reading', () => {
  it('running and waiting, the red mark, quiet when nothing runs or waits', () => {
    expect(ciReading(busyCi)).toEqual({ running: 3, waiting: 3, failed: true, quiet: false })
    expect(readingLabel(ciReading(busyCi))).toBe('CI: 3 running, 3 waiting, last run failed')
    expect(readingLabel(ciReading(quietCi))).toBe('CI: idle')
    expect(readingLabel({ ...ciReading(quietCi), failed: true })).toBe('CI: idle, last run failed')
  })
})

describe('rows', () => {
  it('names where a run runs and what it is', () => {
    const [gate, geoplan] = busyCi.running
    const [push] = busyCi.waiting

    expect(gate && [runPlace(gate), runTitle(gate)]).toEqual(['gate/pr-820', '#820 Schedules'])
    expect(geoplan && runPlace(geoplan)).toBe('#64')
    expect(push && runPlace(push)).toBe('push main')
    expect(runPlace({ event: 'pull_request', branch: 'feat/x', pr: undefined })).toBe('feat/x')
  })

  it('times a run from its first job on the box', () => {
    const [gate] = busyCi.running

    expect(gate && runElapsed(gate, ciNow)).toBe('3m')
    expect(spanText(45_000)).toBe('45s')
    expect(spanText(65 * minute)).toBe('1h 05m')
    expect(spanText(-5)).toBe('0s')
  })

  it("shortens a job's name to its matrix value, the shard dropped", () => {
    expect(jobLabel('unit (all)')).toBe('unit')
    expect(jobLabel('e2e (chromium 1/1)')).toBe('e2e chromium')
    expect(jobLabel('e2e (native-runtime native-singletons 1/1)')).toBe(
      'e2e native-runtime native-singletons'
    )
    expect(jobLabel('static')).toBe('static')
  })
})

describe('the box', () => {
  it('slots and admitted runs, pressure past the load rule in red, a stale minter noted', () => {
    expect(boxLine(busyCi)).toBe('slots 9/16 · full 2/2 · light 1/1')
    expect(busyCi.box.cpu && pressureWindows(busyCi.box.cpu)).toBe('9.4% · 12% · 18%')
    expect(isPressed(busyCi.box.memory, 5)).toBe(true)
    expect(isPressed(busyCi.box.cpu, 25)).toBe(false)
    expect(staleText(busyCi)).toBeUndefined()
    expect(staleText({ ...busyCi, polledAt: ciNow - 3 * minute })).toBe('minter polled 3m ago')
    expect(staleText({ ...busyCi, polledAt: undefined })).toBe('minter not polling')
  })
})

describe('the merge queue', () => {
  it('the next three, then the rest; the count is those still going', () => {
    const queue = busyCi.mergeQueue

    expect(queue && queueView(queue)).toMatchObject({
      shown: [{ pr: 820 }, { pr: 828 }, { pr: 830 }],
      more: 2,
      moreText: '+2 more: #827, #825',
      count: 4
    })
  })

  it("says each pull request's stage and how it ended", () => {
    const entry = busyCi.mergeQueue?.entries[0]

    expect(entry && gateStateText(entry, ciNow)).toBe('gate 3m')
    // A later write within the stage (the title, a run found) keeps its time.
    expect(entry && gateStateText({ ...entry, updatedAt: ciNow - 1000 }, ciNow)).toBe('gate 3m')
    expect(entry && gateStateText({ ...entry, outcome: 'failed' }, ciNow)).toBe('failed at gate')
    expect(entry && gateStateText({ ...entry, outcome: 'stopped' }, ciNow)).toBe('stopped at gate')
    expect(entry && gateStateText({ ...entry, stage: 'smoke', outcome: 'passed' }, ciNow)).toBe(
      'deployed'
    )
    expect(entry && gateStateText({ ...entry, outcome: 'passed', dry: true }, ciNow)).toBe(
      'passed · dry'
    )
  })
})
