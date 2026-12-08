import { describe, expect, it } from 'vitest'
import {
  agentTrees,
  browserCount,
  cwdPath,
  oldestFirst,
  parseBytes,
  parseCgroupPath,
  parseCgroupProcs,
  parseCmdline,
  parseCpuUsage,
  parseLoadAverage,
  parseMemInfo,
  parsePressure,
  parseSessionId,
  parseStat,
  parseStatus,
  parseUptime,
  processName,
  scopeNames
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
  it('reads some and full, avg10, avg60 and avg300', () => {
    expect(
      parsePressure(
        [
          'some avg10=13.46 avg60=11.16 avg300=10.83 total=48149631834',
          'full avg10=12.58 avg60=10.66 avg300=10.41 total=42992610616',
          ''
        ].join('\n')
      )
    ).toEqual({
      some: { avg10: 13.46, avg60: 11.16, avg300: 10.83 },
      full: { avg10: 12.58, avg60: 10.66, avg300: 10.41 }
    })
  })

  it("leaves full out where the kernel's cpu file has only some", () => {
    expect(parsePressure('some avg10=0.00 avg60=6.56 avg300=5.35 total=72524736427\n')).toEqual({
      some: { avg10: 0, avg60: 6.56, avg300: 5.35 },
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
    ).toEqual({
      some: { avg10: 16.04, avg60: 10.31, avg300: 4.12 },
      full: { avg10: 15.9, avg60: 10.02, avg300: 4.01 }
    })
  })

  it('reads cgroup.procs, one pid per line', () => {
    expect(parseCgroupProcs('2526743\n2526750\n\n')).toEqual([2526743, 2526750])
    expect(parseCgroupProcs('')).toEqual([])
  })

  it("reads a cgroup's CPU time and byte counters", () => {
    expect(parseCpuUsage('usage_usec 220850131\nuser_usec 200000000\nsystem_usec 20850131\n')).toBe(
      220_850_131
    )
    expect(parseCpuUsage('nr_periods 0\n')).toBeUndefined()
    expect(parseBytes('6544130048\n')).toBe(6_544_130_048)
    expect(parseBytes('max\n')).toBeUndefined()
    expect(parseBytes('')).toBeUndefined()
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
})

describe('names, folders, cores', () => {
  it("drops a program's version from its name", () => {
    expect(processName('next-server (v1')).toBe('next-server')
    expect(processName('workerd')).toBe('workerd')
  })

  it("drops the kernel's (deleted) from a removed folder", () => {
    expect(cwdPath('/home/me/dev/x (deleted)')).toBe('/home/me/dev/x')
  })

  it('splits a command line on NULs, keeping empty arguments inside it', () => {
    expect(parseCmdline('node\0/usr/bin/pnpm\0-s\0models:check\0')).toEqual([
      'node',
      '/usr/bin/pnpm',
      '-s',
      'models:check'
    ])
    expect(parseCmdline('a\0\0b\0')).toEqual(['a', '', 'b'])
    expect(parseCmdline('')).toEqual([])
  })
})

describe('environment', () => {
  it('keeps only the OpenCode session that ran it, when it looks like one', () => {
    expect(
      parseSessionId(
        'PATH=/usr/bin\0OPENCODE_SESSION_ID=ses_dd9e246b3ffebtNd3dahmKYxif\0SECRET=x\0'
      )
    ).toBe('ses_dd9e246b3ffebtNd3dahmKYxif')
    expect(parseSessionId('OPENCODE_SESSION_ID=$(rm -rf)\0')).toBeUndefined()
    expect(parseSessionId('PATH=/usr/bin\0')).toBeUndefined()
  })
})

describe("a cgroup's processes", () => {
  const member = (pid: number, ppid: number, name: string, start = pid) => ({
    pid,
    ppid,
    name,
    start
  })

  it('names them most frequent first, at most eight', () => {
    const members = [
      member(1, 0, 'node'),
      member(2, 1, 'workerd'),
      member(3, 1, 'workerd'),
      member(4, 1, 'esbuild')
    ]

    expect(scopeNames(members)).toEqual(['workerd', 'esbuild', 'node'])
    expect(scopeNames(members, 1)).toEqual(['workerd'])
  })

  it('counts browsers, not their renderers and helpers', () => {
    expect(
      browserCount([
        member(10, 1, 'node'),
        member(11, 10, 'chrome'),
        member(12, 11, 'chrome'),
        member(13, 11, 'chrome_crashpad'),
        member(14, 10, 'headless_shell'),
        member(15, 14, 'headless_shell')
      ])
    ).toBe(2)
  })

  it('lists the oldest first, ties by pid', () => {
    expect(
      oldestFirst([member(5, 1, 'b', 200), member(9, 1, 'a', 100), member(3, 1, 'c', 200)]).map(
        item => item.pid
      )
    ).toEqual([9, 3, 5])
  })
})

describe("agents' trees in a service's cgroup", () => {
  const member = (pid: number, ppid: number, name: string) => ({ pid, ppid, name, start: pid })

  it('splits the shells the server started and orphans, leaving the server and its tools', () => {
    const trees = agentTrees(
      [
        member(200, 942, 'opencode'),
        member(201, 200, 'browse'),
        member(202, 201, 'chrome'),
        member(210, 200, 'zsh'),
        member(211, 210, 'zsh'),
        member(212, 211, 'loop.sh'),
        member(213, 212, 'MainThread'),
        member(220, 200, 'zsh'),
        member(221, 220, 'timeout'),
        member(230, 942, 'agent-browser'),
        member(231, 230, 'chrome')
      ],
      200
    )

    expect(Array.from(trees, ([root, tree]) => [root, tree.map(item => item.pid)])).toEqual([
      [210, [210, 211, 212, 213]],
      [230, [230, 231]]
    ])
  })

  it("reads a process's resident and swapped memory", () => {
    expect(parseStatus('Name:\tgrep\nVmRSS:\t    2672 kB\nVmSwap:\t     100 kB\n')).toEqual({
      rss: 2672 * 1024,
      swap: 100 * 1024
    })
    expect(parseStatus('Name:\tkworker/0:1\n')).toEqual({ rss: 0, swap: 0 })
  })
})
