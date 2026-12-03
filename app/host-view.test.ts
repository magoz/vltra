import { describe, expect, it } from 'vitest'
import {
  ageText,
  axisMiddle,
  barParts,
  clockText,
  commandName,
  coresFigure,
  cpuFigure,
  cpuOverloaded,
  cpuParts,
  cpuPercent,
  groupMeta,
  idleText,
  idleTitle,
  isIdleGroup,
  isNoticeableCommand,
  isPartial,
  graphEnd,
  graphStart,
  gigabytes,
  groupTitle,
  historySlots,
  hostFacts,
  hostRanges,
  kindTag,
  leftoverText,
  loadText,
  memoryHeadline,
  memoryFigure,
  memoryParts,
  memoryStalled,
  memoryText,
  rangeText,
  serviceRows,
  legendEntries,
  legendLine,
  legendTitle,
  captionCores,
  captionMemory,
  slotOf,
  spikeText,
  spaceText,
  stallNote,
  uptimeText
} from '@/app/host-view'
import {
  busyHost,
  busyUsage,
  hostHistoryUntil,
  neighbourStallHost,
  swappingHost
} from '@/app/testing/host-fixtures'
import type { HostMemoryWaits, HostSummary } from '@/lib/data/vltra/types'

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

describe('the stall note', () => {
  it('says nothing while OpenCode does not wait, however the machine stalls', () => {
    expect(stallNote(neighbourStallHost)).toBeUndefined()
  })

  it('says OpenCode or Vltra waits on memory', () => {
    expect(stallNote(swappingHost)).toBe('OpenCode waits on memory 7%')
    expect(stallNote({ ...swappingHost, memoryWaits: { opencode: 6, vltra: 8 } })).toBe(
      'OpenCode waits on memory 6% · Vltra waits on memory 8%'
    )
  })

  it("without their cgroups, the machine's stall, else nothing", () => {
    expect(stallNote(busy)).toBe('tasks wait on memory 10%')
    expect(stallNote(quiet)).toBeUndefined()
  })
})

describe('figures', () => {
  it('writes sizes in GB, cores, ages, uptime and the facts', () => {
    expect(spaceText({ used: 28 * gib, total: 62 * gib })).toBe('28 / 62 GB')
    expect(memoryText(4.4 * gib)).toBe('4.4 GB')
    expect(memoryText(85 * 2 ** 20)).toBe('85 MB')
    // The panel's GB column: one decimal under 10, whole past it; small ones too.
    expect([68 * 2 ** 20, 2.4 * gib, 12.3 * gib].map(gigabytes)).toEqual(['0.1', '2.4', '12'])
    expect([21.04, 5.33, 1, 0].map(coresFigure)).toEqual(['21', '5.3', '1.0', '0.0'])
    expect([40, 12 * 60, 6 * 3600 + 59, 3 * 86_400].map(ageText)).toEqual([
      '40s',
      '12m',
      '6h',
      '3d'
    ])
    expect(uptimeText(5 * 3600)).toBe('up 5 h')
    // Cores and RAM are the bars'; the disk's figures on hover.
    expect(hostFacts(busyHost)).toEqual({
      uptime: 'up 32 days',
      disk: { text: 'disk 72%', title: '115 / 160 GB used' }
    })
    expect(hostFacts({ ...busyHost, disk: undefined })).toEqual({ uptime: 'up 32 days' })
  })

  it('names commands: tags, instances, browsers', () => {
    const [effect] = busyUsage.groups
    const [check, e2e] = effect?.commands ?? []

    if (check === undefined || e2e === undefined) throw new Error('no commands')

    expect(kindTag(check)).toBe('model check')
    expect(kindTag(e2e)).toBe('e2e')
    expect(kindTag({ kind: 'test', command: 'pnpm test' })).toBe('test')
    expect(commandName(e2e)).toBe('pnpm test:e2e + 4 Chromes')
    expect(commandName({ ...check, command: 'chrome', instances: 3 })).toBe('chrome ×3')
  })

  it('titles groups by session, else by place; says how many work and run', () => {
    const [effect, lost] = busyUsage.groups

    if (effect === undefined || lost === undefined) throw new Error('no groups')

    expect(groupTitle(effect)).toBe('EFFECT UI: feat/effect-ui-port')
    expect(groupMeta(effect)).toBe('o-o · 3 sessions working · 2 commands')
    expect(groupMeta({ ...lost, working: 0 })).toBe('o-o · not working · 1 command')

    const place = { ...lost, session: undefined, repo: undefined, directory: '/home/me/scratch' }

    expect(groupTitle(place)).toBe('~/scratch')
    expect(groupTitle({ ...place, label: 'OpenCode shell', directory: '/tmp' })).toBe(
      'OpenCode shell · /tmp'
    )
    expect(groupMeta(place)).toBe('no session · 1 command')
  })

  it('folds small commands into the meta line: rows only for a twentieth of a core or a tenth of a GB', () => {
    const [effect] = busyUsage.groups
    const [check] = effect?.commands ?? []

    if (effect === undefined || check === undefined) throw new Error('no commands')

    const tail = { ...check, command: 'tail -f log', cores: 0, memory: 2 ** 20, memoryWait: 0 }

    expect(isNoticeableCommand(check)).toBe(true)
    expect(isNoticeableCommand(tail)).toBe(false)
    expect(groupMeta({ ...effect, commands: [...effect.commands, tail, tail] })).toBe(
      'o-o · 3 sessions working · 4 commands (2 small)'
    )
  })

  it('names idle groups (under a twentieth of a core) by repo or folder, command and memory', () => {
    const [, lost] = busyUsage.groups

    if (lost === undefined) throw new Error('no group')

    const [chart] = lost.commands

    if (chart === undefined) throw new Error('no command')

    const dev = {
      ...lost,
      session: { id: 'ses_invest', title: 'Investor portal' },
      repo: 'invest',
      cores: 0,
      memory: 2 * gib,
      commands: [
        { ...chart, kind: 'dev-server' as const, command: 'pnpm dev', cores: 0 },
        { ...chart, kind: 'browser' as const, command: 'chrome', instances: 2, cores: 0 }
      ]
    }

    const scratch = {
      directory: '/home/me/scratch',
      working: 0,
      cores: 0.01,
      memory: 85 * 2 ** 20,
      commands: []
    }

    expect(isIdleGroup(dev)).toBe(true)
    expect(isIdleGroup(scratch)).toBe(true)
    expect(isIdleGroup(lost)).toBe(false)
    expect(idleText(dev)).toBe('invest pnpm dev +1')
    expect(idleText(scratch)).toBe('scratch')
    expect(idleTitle([dev, scratch])).toBe(
      'Investor portal: pnpm dev, chrome ×2, 2.0 GB\n~/scratch: 85 MB'
    )
  })

  it('sums up the services and the leftovers', () => {
    expect(serviceRows(busyUsage.services).map(row => row.name)).toEqual([
      'OpenCode',
      'Vltra',
      'Test databases ×7',
      'System services ×30'
    ])
    const [leftover] = busyUsage.leftovers

    if (leftover === undefined) throw new Error('no leftover')

    expect(leftoverText(leftover)).toBe(
      ' in legendary-10x · feat/downstream-todos-decisions, 6h, 0.5 GB'
    )
  })
})

describe('bars', () => {
  it('stacks the four largest kinds in ink steps, the rest as one, then empty and over', () => {
    expect(
      barParts({
        shares: [
          { key: 'a', value: 1 },
          { key: 'b', value: 8 },
          { key: 'c', value: 0 },
          { key: 'd', value: 4 },
          { key: 'e', value: 2 },
          { key: 'f', value: 0.5 }
        ],
        used: 17,
        capacity: 32,
        over: 20
      })
    ).toEqual([
      { key: 'b', value: 8, tone: 1 },
      { key: 'd', value: 4, tone: 2 },
      { key: 'e', value: 2, tone: 3 },
      { key: 'a', value: 1, tone: 4 },
      { key: 'rest', value: 2, tone: 5 },
      { key: 'empty', value: 15, tone: 'empty' },
      { key: 'over', value: 20, tone: 'over' }
    ])
  })

  it('draws CPU over the cores, the load past them red (half the cores at most); memory over RAM', () => {
    const cpu = cpuParts(busyHost, busyUsage.kinds, busyUsage.cores)

    // 28.6 of the 29 cores in use by kind: the rest, 0.4, in the fifth step.
    expect(cpu.map(part => part.tone)).toEqual([1, 2, 3, 4, 5, 'empty', 'over'])
    expect(cpu.find(part => part.tone === 'over')?.value).toBeCloseTo(16)
    expect(cpu.find(part => part.tone === 'empty')?.value).toBeCloseTo(3)

    const memory = memoryParts(busyHost, busyUsage.kinds)

    expect(memory.map(part => part.key)).toEqual([
      'model-check',
      'database',
      'test',
      'service',
      'rest',
      'empty'
    ])
    // RAM + swap in use over RAM, as the figure and the graph's dashed line.
    expect(memory.reduce((sum, part) => sum + part.value, 0)).toBe(62 * gib)
    expect(memory.find(part => part.tone === 'empty')?.value).toBe(28 * gib)
    // Past RAM the kinds fill the bar, nothing empty.
    expect(memoryParts(swappingHost, []).map(part => part.tone)).toEqual([5])
  })

  it('titles each bar with its one figure and the load', () => {
    expect(cpuFigure(busyHost, 29)).toEqual({ value: '29', rest: ' of 32 cores', bad: false })
    expect(loadText(busyHost)).toEqual({ text: 'load 163%', bad: true })
    expect(loadText(swappingHost)).toEqual({ text: 'load 93%', bad: false })
    // RAM + swap summed before rounding (20.6 + 19.7 is 40, not 21 + 20), of RAM.
    expect(memoryFigure(busyHost)).toEqual({
      value: '34',
      rest: ' of 62 GB',
      bad: false,
      swap: '13'
    })
    expect(
      memoryFigure({
        ...busyHost,
        memory: { used: 20.6 * gib, total: 62 * gib },
        swap: { used: 19.7 * gib, total: 62 * gib }
      })?.value
    ).toBe('40')
    // Red past RAM; no swap note with next to none in swap.
    expect(memoryFigure(swappingHost)).toMatchObject({ value: '77', bad: true })
    expect(memoryFigure({ ...busyHost, swap: { used: 2 ** 20, total: 62 * gib } })?.swap).toBe(
      undefined
    )
    expect(memoryFigure({ ...busyHost, memory: undefined })).toBeUndefined()
  })

  it('keeps each legend to one line: three kinds, then how many more; all on hover', () => {
    const cpu = legendEntries(cpuParts(busyHost, busyUsage.kinds, 29), captionCores)

    expect(cpu.map(entry => entry.name)).toEqual([
      'model checks',
      'tests',
      'services',
      'databases',
      'other'
    ])
    expect(legendLine(cpu).shown.map(entry => entry.name)).toEqual([
      'model checks',
      'tests',
      'services'
    ])
    expect(legendLine(cpu).more).toBe(2)
    expect(legendLine(cpu.slice(0, 2)).more).toBe(0)
    expect(legendTitle(cpu, coresFigure)).toBe(
      'model checks 22 · tests 5.3 · services 1.0 · databases 0.3 · other 0.4'
    )
    expect(
      legendEntries(memoryParts(busyHost, busyUsage.kinds), captionMemory).map(entry => entry.name)
    ).toEqual(['model checks', 'databases', 'tests', 'services', 'other'])
  })
})

describe('the last hour', () => {
  const now = Date.UTC(2026, 11, 2, 13, 22, 30)

  it('lays the minutes in 60 slots, the current one last, missing ones empty', () => {
    const slots = historySlots(hostHistoryUntil(now, 20), now)

    expect(slots).toHaveLength(60)
    expect(slots.slice(0, 40).every(slot => slot === undefined)).toBe(true)
    expect(slots[59]?.at).toBe(Date.UTC(2026, 11, 2, 13, 22))
    expect(slotOf(Date.UTC(2026, 11, 2, 13, 12), now, hostHistoryUntil(now))).toBe(49)
  })

  it("ends at the latest minute when the page's clock lags behind it", () => {
    const history = hostHistoryUntil(now + 60_000, 5)

    expect(graphEnd(history, now)).toBe(Date.UTC(2026, 11, 2, 13, 23))
    expect(graphEnd(hostHistoryUntil(now, 5), now)).toBe(now)
  })

  it('says since when only once the first slot is empty, whatever the clock within a bucket', () => {
    const full = hostHistoryUntil(now, 60, '10m')

    // The first bucket's sample (5 s in) comes after `end` less 59 buckets when `end` is early in its own.
    expect(isPartial(full, now + 1000)).toBe(false)
    expect(isPartial(full, now + 9000)).toBe(false)
    expect(graphStart(full, now + 9000)).toBe(now - 590_000)
    expect(isPartial(hostHistoryUntil(now, 59, '10m'), now)).toBe(true)
    expect(isPartial(hostHistoryUntil(now, 20), now)).toBe(true)
    expect(isPartial(hostHistoryUntil(now), now)).toBe(false)
  })

  it('lays 10 s and 30 s buckets in 60 slots of their own size', () => {
    const tenSeconds = historySlots(hostHistoryUntil(now, 6, '10m'), now)
    const thirtySeconds = historySlots(hostHistoryUntil(now, 60, '30m'), now)

    expect(tenSeconds).toHaveLength(60)
    expect(tenSeconds.slice(0, 54).every(slot => slot === undefined)).toBe(true)
    expect(tenSeconds[59]?.at).toBe(now)
    expect(tenSeconds[54]?.at).toBe(now - 50_000)
    expect(slotOf(now - 100_000, now, hostHistoryUntil(now, 6, '10m'))).toBe(49)
    expect(thirtySeconds.every(slot => slot !== undefined)).toBe(true)
    expect(thirtySeconds[0]?.at).toBe(now - 59 * 30_000)
    expect(slotOf(now - 10 * 30_000, now, hostHistoryUntil(now, 60, '30m'))).toBe(49)
  })

  it('labels spikes to the minute by the minute, to the second below it', () => {
    const spike = { at: Date.UTC(2026, 11, 2, 13, 10, 30), command: 'models:check', cores: 21 }

    expect(spikeText(spike, 60_000)).toBe(`${clockText(spike.at)} models:check, 21 cores`)
    expect(spikeText(spike, 30_000)).toBe(`${clockText(spike.at)}:30 models:check, 21 cores`)
    expect(spikeText({ ...spike, cores: 1 }, 10_000)).toBe(
      `${clockText(spike.at)}:30 models:check, 1.0 core`
    )
  })

  it('lays the day in 48 half-hours, the current one last; its axis has a middle', () => {
    const day = hostHistoryUntil(now, undefined, '24h')
    const slots = historySlots(day, now)
    const halfHour = 30 * 60_000

    expect(slots).toHaveLength(48)
    expect(slots.every(slot => slot !== undefined)).toBe(true)
    expect(slots[47]?.at).toBe(Date.UTC(2026, 11, 2, 13))
    expect(slots[0]?.at).toBe(Date.UTC(2026, 11, 1, 13, 30))
    expect(graphStart(day, now)).toBe(Date.UTC(2026, 11, 1, 13, 30))
    expect(slotOf(Date.UTC(2026, 11, 2, 8), now, day)).toBe(37)
    expect(axisMiddle(day, now)).toBe(Date.UTC(2026, 11, 2, 1, 30))
    expect(axisMiddle(hostHistoryUntil(now), now)).toBeUndefined()
    expect(isPartial(day, now)).toBe(false)
    expect(isPartial(hostHistoryUntil(now, 47, '24h'), now)).toBe(true)
    expect(
      spikeText({ at: Date.UTC(2026, 11, 2, 12, 30), command: 'models:check', cores: 21 }, halfHour)
    ).toBe(`${clockText(Date.UTC(2026, 11, 2, 12, 30))} models:check, 21 cores`)
  })

  it("names each range and its bars, in the picker's order", () => {
    expect(hostRanges).toEqual(['10m', '30m', '1h', '24h'])
    expect(hostRanges.map(range => rangeText[range].label)).toEqual([
      'Last 10 min',
      'Last 30 min',
      'Last hour',
      'Last 24 hours'
    ])
    expect(hostRanges.map(range => rangeText[range].choice)).toEqual(['10m', '30m', '1h', '24h'])
    expect(hostRanges.map(range => rangeText[range].bar)).toEqual([
      '10 s',
      '30 s',
      'minute',
      '30 min'
    ])
  })
})
