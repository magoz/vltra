import { describe, expect, it } from 'vitest'
import {
  busiestCgroup,
  coresUsed,
  cwdPath,
  inheritedFolders,
  parseCgroupPath,
  parseCgroupProcs,
  parseLoadAverage,
  parseMemInfo,
  parsePressure,
  parseStat,
  parseStatus,
  parseUptime,
  processName
} from '@/lib/services/host/proc'

describe('loadavg', () => {
  it('reads the 1, 5 and 15 minute averages', () => {
    expect(parseLoadAverage('22.65 22.22 19.80 7/8370 1642482\n')).toEqual({
      one: 22.65,
      five: 22.22,
      fifteen: 19.8
    })
  })

  it('answers nothing for anything else', () => {
    expect(parseLoadAverage('')).toBeUndefined()
    expect(parseLoadAverage('load: high')).toBeUndefined()
  })
})

describe('uptime', () => {
  it('reads the seconds since boot', () => {
    expect(parseUptime('2842087.46 80628909.31\n')).toBe(2842087.46)
    expect(parseUptime('')).toBeUndefined()
  })
})

describe('meminfo', () => {
  const sample = [
    'MemTotal:       65098100 kB',
    'MemFree:        29251896 kB',
    'MemAvailable:   29837180 kB',
    'Buffers:               0 kB',
    'SwapTotal:      65097724 kB',
    'SwapFree:       14388020 kB',
    'HugePages_Total:       0',
    ''
  ].join('\n')

  it('reads total and available memory and swap, in bytes', () => {
    expect(parseMemInfo(sample)).toEqual({
      total: 65098100 * 1024,
      available: 29837180 * 1024,
      swapTotal: 65097724 * 1024,
      swapFree: 14388020 * 1024
    })
  })

  it('counts no swap when the kernel lists none', () => {
    expect(parseMemInfo('MemTotal: 1000 kB\nMemAvailable: 500 kB\n')).toEqual({
      total: 1024000,
      available: 512000,
      swapTotal: 0,
      swapFree: 0
    })
  })

  it('needs MemAvailable (kernels before 3.14 lack it)', () => {
    expect(parseMemInfo('MemTotal: 1000 kB\nMemFree: 500 kB\n')).toBeUndefined()
  })
})

describe('pressure', () => {
  it('reads some and full, avg10 and avg60', () => {
    expect(
      parsePressure(
        [
          'some avg10=13.46 avg60=11.16 avg300=10.83 total=48149631834',
          'full avg10=12.58 avg60=10.66 avg300=10.41 total=42992610616',
          ''
        ].join('\n')
      )
    ).toEqual({ some: { avg10: 13.46, avg60: 11.16 }, full: { avg10: 12.58, avg60: 10.66 } })
  })

  it("leaves full out where the kernel's cpu file has only some", () => {
    expect(parsePressure('some avg10=0.00 avg60=6.56 avg300=5.35 total=72524736427\n')).toEqual({
      some: { avg10: 0, avg60: 6.56 },
      full: undefined
    })
  })

  it('answers nothing without a some line', () => {
    expect(parsePressure('')).toBeUndefined()
  })
})

describe('cgroups', () => {
  const opencode = '/user.slice/user-1000.slice/user@1000.service/session.slice/opencode.service'

  it("reads a process's cgroup v2 path from /proc/<pid>/cgroup", () => {
    expect(parseCgroupPath(`0::${opencode}\n`)).toBe(opencode)
    // Hybrid hierarchies list the v1 controllers first.
    expect(parseCgroupPath(`12:memory:/user.slice\n1:name=systemd:/x\n0::/init.scope\n`)).toBe(
      '/init.scope'
    )
    expect(parseCgroupPath('0::/\n')).toBe('/')
    expect(parseCgroupPath('12:memory:/user.slice\n')).toBeUndefined()
    expect(parseCgroupPath('')).toBeUndefined()
  })

  it("reads a cgroup's memory.pressure as the kernel's", () => {
    expect(
      parsePressure(
        [
          'some avg10=16.04 avg60=10.31 avg300=4.12 total=12345678',
          'full avg10=15.90 avg60=10.02 avg300=4.01 total=12000000',
          ''
        ].join('\n')
      )
    ).toEqual({ some: { avg10: 16.04, avg60: 10.31 }, full: { avg10: 15.9, avg60: 10.02 } })
  })

  it('reads cgroup.procs, one pid per line', () => {
    expect(parseCgroupProcs('2526743\n2526750\n\n')).toEqual([2526743, 2526750])
    expect(parseCgroupProcs('')).toEqual([])
  })

  it('picks the cgroup waiting most on memory now, the excluded aside', () => {
    const group = (path: string, avg10: number) => ({
      path,
      memory: { some: { avg10, avg60: 0 }, full: undefined }
    })

    const groups = [group('/a', 3), group(opencode, 40), group('/b', 16), group('/c', 16)]

    expect(busiestCgroup(groups, new Set([opencode]))?.path).toBe('/b')
    expect(busiestCgroup(groups, new Set())?.path).toBe(opencode)
    expect(busiestCgroup([group('/a', 0)], new Set())).toBeUndefined()
  })
})

describe('process stat and status', () => {
  it('reads the name, CPU ticks (user + system) and start, past a name with spaces and )', () => {
    const fields = [
      'S 1 1 1 0 -1 4194304 128 0 0 0',
      '700 300', // utime, stime (fields 14, 15)
      '0 0 20 0 1 0',
      '284208746', // starttime (field 22)
      '6344704 475'
    ].join(' ')

    expect(parseStat(`1642487 (next-server (v1) ${fields}`)).toEqual({
      pid: 1642487,
      ppid: 1,
      comm: 'next-server (v1',
      state: 'S',
      ticks: 1000,
      start: 284208746
    })
    expect(parseStat(`42 (a) b) ${fields}`)?.comm).toBe('a) b')
  })

  it('answers nothing for a truncated stat', () => {
    expect(parseStat('')).toBeUndefined()
    expect(parseStat('12 (x) S 1')).toBeUndefined()
  })

  it('reads resident and swapped memory in bytes, none for kernel threads', () => {
    expect(parseStatus('Name:\tgrep\nVmRSS:\t    2672 kB\nVmSwap:\t     100 kB\n')).toEqual({
      rss: 2672 * 1024,
      swap: 100 * 1024
    })
    expect(parseStatus('Name:\tkworker/0:1\nState:\tI (idle)\n')).toEqual({ rss: 0, swap: 0 })
  })
})

describe('names, folders, cores', () => {
  it("drops a program's version from its name", () => {
    expect(processName('next-server (v1')).toBe('next-server')
    expect(processName('workerd')).toBe('workerd')
  })

  it("drops the kernel's (deleted) from a removed folder", () => {
    expect(cwdPath('/home/me/dev/x (deleted)')).toBe('/home/me/dev/x')
  })

  it('turns CPU ticks over wall time into cores', () => {
    expect(coresUsed({ before: 100, after: 1100, seconds: 5, tick: 100 })).toBe(2)
    expect(coresUsed({ before: 100, after: 100, seconds: 0, tick: 100 })).toBe(0)
  })
})

describe('inherited folders', () => {
  it("takes the nearest ancestor's folder when a process hides its own", () => {
    const folders = inheritedFolders([
      { pid: 1, ppid: 0, cwd: undefined },
      { pid: 10, ppid: 1, cwd: '/repos/o-o-fix' },
      { pid: 11, ppid: 10, cwd: undefined },
      { pid: 12, ppid: 11, cwd: undefined },
      { pid: 20, ppid: 1, cwd: undefined }
    ])

    expect(folders.get(12)).toBe('/repos/o-o-fix')
    expect(folders.get(10)).toBe('/repos/o-o-fix')
    expect(folders.get(20)).toBeUndefined()
  })

  it('stops on a loop', () => {
    expect(
      inheritedFolders([
        { pid: 1, ppid: 2, cwd: undefined },
        { pid: 2, ppid: 1, cwd: undefined }
      ]).get(1)
    ).toBeUndefined()
  })
})
