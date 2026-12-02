import { describe, expect, it } from 'vitest'
import {
  consumerName,
  coresText,
  cpuNote,
  cpuOverloaded,
  cpuPercent,
  memoryHeadline,
  memoryStalled,
  memoryText,
  placeText,
  spaceText,
  stallNote,
  uptimeText,
  waiterName
} from '@/app/host-view'
import { neighbourStallHost, swappingHost } from '@/app/testing/host-fixtures'
import type { HostConsumer, HostMemoryWaits, HostSummary } from '@/lib/data/vltra/types'

const gib = 2 ** 30

const quiet: HostSummary = {
  hostname: 'box',
  cores: 32,
  uptime: 32 * 86_400,
  load: { one: 13.1, five: 12, fifteen: 11 },
  cpuPressure: { some: 1 },
  memory: { used: 24 * gib, total: 62 * gib },
  swap: { used: 2 * gib, total: 62 * gib },
  memoryPressure: { some: 0.4, full: 0.1 },
  disk: { used: 115 * gib, total: 160 * gib }
}

const busy: HostSummary = {
  ...quiet,
  load: { one: 29.6, five: 22.7, fifteen: 18.4 },
  cpuPressure: { some: 10.2 },
  swap: { used: 49 * gib, total: 62 * gib },
  memoryPressure: { some: 10.4, full: 9 }
}

describe('thresholds', () => {
  it('CPU is the 1-minute load over the cores, red once the load reaches them', () => {
    expect(Math.round(cpuPercent(busy))).toBe(93)
    expect(cpuOverloaded(busy)).toBe(false)
    expect(cpuOverloaded({ ...busy, load: { ...busy.load, one: 32 } })).toBe(true)
    expect(cpuPercent({ ...busy, load: { ...busy.load, one: 40 } })).toBe(125)
  })

  it("memory stalls when OpenCode's or Vltra's cgroup waits 5% of the last minute", () => {
    const waits = (memoryWaits: HostMemoryWaits) => ({ ...busy, memoryWaits })

    // The machine stalls 10%; only theirs count.
    expect(memoryStalled(waits({ opencode: 0, vltra: 0 }))).toBe(false)
    expect(memoryStalled(waits({ opencode: 4.99, vltra: 0 }))).toBe(false)
    expect(memoryStalled(waits({ opencode: 5, vltra: 0 }))).toBe(true)
    expect(memoryStalled(waits({ opencode: 0, vltra: 6 }))).toBe(true)
    expect(memoryStalled(waits({ vltra: 6 }))).toBe(true)
    expect(memoryStalled(neighbourStallHost)).toBe(false)
    expect(memoryStalled(swappingHost)).toBe(true)
  })

  it("without their cgroups, the machine's stall from 5% of the last minute", () => {
    expect(memoryStalled(quiet)).toBe(false)
    expect(memoryStalled({ ...quiet, memoryPressure: { some: 4.99 } })).toBe(false)
    expect(memoryStalled({ ...quiet, memoryPressure: { some: 5 } })).toBe(true)
    expect(memoryStalled({ ...quiet, memoryPressure: undefined })).toBe(false)
    // Only another cgroup named: no word on theirs either.
    expect(memoryStalled({ ...busy, memoryWaits: {} })).toBe(true)
  })

  it('the header names RAM normally, swap in red while stalled, RAM in red without swap', () => {
    expect(memoryHeadline(quiet)).toMatchObject({ label: 'RAM', bad: false })
    expect(Math.round(memoryHeadline(quiet)?.percent ?? 0)).toBe(39)
    expect(memoryHeadline(busy)).toMatchObject({ label: 'swap', bad: true })
    expect(Math.round(memoryHeadline(busy)?.percent ?? 0)).toBe(79)
    expect(memoryHeadline({ ...busy, swap: undefined })).toMatchObject({ label: 'RAM', bad: true })
    expect(memoryHeadline({ ...quiet, memory: undefined, swap: undefined })).toBeUndefined()
  })

  it('stays RAM, in ink, while only another job stalls', () => {
    expect(memoryHeadline(neighbourStallHost)).toMatchObject({ label: 'RAM', bad: false })
    expect(memoryHeadline({ ...neighbourStallHost, swap: undefined })).toMatchObject({
      label: 'RAM',
      bad: false
    })
  })
})

describe('notes', () => {
  it('says the load averages and how long tasks waited for a CPU', () => {
    expect(cpuNote(busy)).toBe(
      'load 29.6 · 22.7 · 18.4 (1, 5, 15 min); waited for a CPU 10% of the time'
    )
    expect(cpuNote({ ...busy, cpuPressure: undefined })).toBe(
      'load 29.6 · 22.7 · 18.4 (1, 5, 15 min)'
    )
  })

  const other = neighbourStallHost.memoryWaits?.other

  it('names another job stalling alone, muted, and says OpenCode is unaffected', () => {
    expect(stallNote(neighbourStallHost)).toEqual({
      text: 'everystate ×4 (o-o · feat/owner-context-cache) waits on memory 16% of the time; OpenCode unaffected',
      bad: false
    })
    expect(stallNote({ ...neighbourStallHost, memoryWaits: { vltra: 0, other } })).toEqual({
      text: 'everystate ×4 (o-o · feat/owner-context-cache) waits on memory 16% of the time; Vltra unaffected',
      bad: false
    })
  })

  it('without a job named, the machine stalling, muted, OpenCode unaffected', () => {
    expect(stallNote({ ...busy, memoryWaits: { opencode: 0.3, vltra: 0 } })).toEqual({
      text: 'tasks stalled on memory 10% of the time; OpenCode unaffected',
      bad: false
    })
  })

  it('says OpenCode or Vltra waits on memory, red, then the other job', () => {
    expect(stallNote(swappingHost)).toEqual({
      text: 'OpenCode waits on memory 7% of the time',
      bad: true
    })
    expect(stallNote({ ...busy, memoryWaits: { opencode: 7.2, vltra: 5.5, other } })).toEqual({
      text: 'OpenCode waits on memory 7% of the time; Vltra waits on memory 6% of the time; everystate ×4 (o-o · feat/owner-context-cache) waits on memory 16% of the time',
      bad: true
    })
  })

  it('without their cgroups, the machine stalling, red', () => {
    expect(stallNote(busy)).toEqual({
      text: 'swapping: tasks stalled on memory 10% of the time',
      bad: true
    })
    expect(stallNote({ ...busy, swap: undefined })).toEqual({
      text: 'short of memory: tasks stalled on memory 10% of the time',
      bad: true
    })
  })

  it('says nothing while nothing stalls', () => {
    expect(stallNote(quiet)).toBeUndefined()
    expect(stallNote({ ...quiet, memoryWaits: { opencode: 0, vltra: 0 } })).toBeUndefined()
  })

  it('names a waiting job by its program, count and place', () => {
    const waiter = (place: NonNullable<HostMemoryWaits['other']>['place'], processes = 1) => ({
      name: 'node',
      processes,
      place,
      some: 9
    })

    expect(waiterName(waiter({ kind: 'unknown' }, 0))).toBe('node')
    expect(waiterName(waiter({ kind: 'directory', directory: '/tmp/x' }))).toBe('node (/tmp/x)')
    expect(waiterName(waiter({ kind: 'checkout', repo: 'vltra', directory: '/r/vltra' }, 2))).toBe(
      'node ×2 (vltra · detached)'
    )
  })
})

describe('figures', () => {
  it('writes sizes in GB, cores, uptime', () => {
    expect(spaceText({ used: 28 * gib, total: 62 * gib })).toBe('28 / 62 GB')
    expect(memoryText(4.4 * gib)).toBe('4.4 GB')
    expect(memoryText(0.8 * gib)).toBe('0.8 GB')
    expect(memoryText(85 * 2 ** 20)).toBe('85 MB')
    expect(coresText(0.43)).toBe('0.4')
    expect(coresText(1.46)).toBe('1.5 cores')
    expect(coresText(19.2)).toBe('19 cores')
    expect(uptimeText(32 * 86_400 + 5)).toBe('up 32 days')
    expect(uptimeText(86_400)).toBe('up 1 day')
    expect(uptimeText(5 * 3600)).toBe('up 5 h')
    expect(uptimeText(30)).toBe('up 1 min')
  })

  it("names a group and where it runs, with the session's title", () => {
    const consumer = (place: HostConsumer['place'], processes = 1): HostConsumer => ({
      name: 'workerd',
      processes,
      cores: 0.7,
      memory: 1.7 * gib,
      place
    })

    expect(consumerName(consumer({ kind: 'unknown' }, 2))).toBe('workerd ×2')
    expect(
      placeText(
        consumer({
          kind: 'checkout',
          repo: 'o-o',
          directory: '/x',
          branch: 'fix/lost-send-ack',
          session: { id: 'ses_1', title: 'Model checking', state: 'working' }
        })
      )
    ).toBe('o-o · fix/lost-send-ack · Model checking')
    expect(placeText(consumer({ kind: 'checkout', repo: 'speldosa', directory: '/x' }))).toBe(
      'speldosa · detached · no session'
    )
    expect(placeText(consumer({ kind: 'opencode' }))).toBe('OpenCode itself')
    expect(placeText(consumer({ kind: 'vltra' }))).toBe('Vltra itself')
    expect(placeText(consumer({ kind: 'directory', directory: '/home/me/subs' }))).toBe('~/subs')
  })
})
