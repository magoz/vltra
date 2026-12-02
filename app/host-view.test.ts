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
  uptimeText
} from '@/app/host-view'
import type { HostConsumer, HostSummary } from '@/lib/data/vltra/types'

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

  it('memory stalls from 5% of the last minute', () => {
    expect(memoryStalled(quiet)).toBe(false)
    expect(memoryStalled({ ...quiet, memoryPressure: { some: 4.99 } })).toBe(false)
    expect(memoryStalled({ ...quiet, memoryPressure: { some: 5 } })).toBe(true)
    expect(memoryStalled({ ...quiet, memoryPressure: undefined })).toBe(false)
  })

  it('the header names RAM normally, swap in red while stalled, RAM in red without swap', () => {
    expect(memoryHeadline(quiet)).toMatchObject({ label: 'RAM', bad: false })
    expect(Math.round(memoryHeadline(quiet)?.percent ?? 0)).toBe(39)
    expect(memoryHeadline(busy)).toMatchObject({ label: 'swap', bad: true })
    expect(Math.round(memoryHeadline(busy)?.percent ?? 0)).toBe(79)
    expect(memoryHeadline({ ...busy, swap: undefined })).toMatchObject({ label: 'RAM', bad: true })
    expect(memoryHeadline({ ...quiet, memory: undefined, swap: undefined })).toBeUndefined()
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

  it('explains a memory stall, only while stalled', () => {
    expect(stallNote(busy)).toBe('swapping: tasks stalled on memory 10% of the time')
    expect(stallNote({ ...busy, swap: undefined })).toBe(
      'short of memory: tasks stalled on memory 10% of the time'
    )
    expect(stallNote(quiet)).toBeUndefined()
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
