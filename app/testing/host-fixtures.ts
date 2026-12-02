import type { HostHeaviest, HostSummary } from '@/lib/data/vltra/types'

// The host's load as `GET /api/vltra/host` and `/host/heaviest` answer it in component tests.

const gib = 2 ** 30

/** A quiet day: CPU 41%, RAM 39%, nothing stalled. */
export const quietHost: HostSummary = {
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

/**
 * The design's busy day: CPU 93%, RAM 45%, swap 79%, tasks stalled on memory 10%, OpenCode's
 * among them 7% of the time.
 */
export const swappingHost: HostSummary = {
  ...quietHost,
  load: { one: 29.6, five: 22.7, fifteen: 18.4 },
  cpuPressure: { some: 10.2 },
  memory: { used: 28 * gib, total: 62 * gib },
  swap: { used: 49 * gib, total: 62 * gib },
  memoryPressure: { some: 10.4, full: 9 },
  memoryWaits: { opencode: 7.2, vltra: 0 }
}

/**
 * One hungry job stalls the machine (10%) on its own: four model checkers in their pnpm scope wait
 * on memory 16% of the time; OpenCode and Vltra do not.
 */
export const neighbourStallHost: HostSummary = {
  ...quietHost,
  load: { one: 11.2, five: 10, fifteen: 9 },
  swap: { used: 14 * gib, total: 62 * gib },
  memoryPressure: { some: 10.4, full: 10 },
  memoryWaits: {
    opencode: 0,
    vltra: 0,
    other: {
      name: 'everystate',
      processes: 4,
      place: {
        kind: 'checkout',
        repo: 'o-o',
        directory: '/home/me/dev/repos/o-o-owner-context-cache',
        branch: 'feat/owner-context-cache'
      },
      some: 16.2
    }
  }
}

/** The design's heaviest list: a model checker with its session, a dev server, OpenCode, Vltra. */
export const heaviestList: HostHeaviest = {
  consumers: [
    {
      name: 'everystate',
      processes: 1,
      cores: 19.2,
      memory: 4.4 * gib,
      place: {
        kind: 'checkout',
        repo: 'o-o',
        directory: '/home/me/dev/repos/o-o-fix-lost-send-ack',
        branch: 'fix/lost-send-ack',
        session: { id: 'ses_busy', title: 'Model checking', state: 'working' }
      }
    },
    {
      name: 'next-server',
      processes: 1,
      cores: 0.1,
      memory: 2.8 * gib,
      place: {
        kind: 'checkout',
        repo: 'speldosa',
        directory: '/home/me/dev/repos/speldosa-feat-sales-page-redesign',
        branch: 'feat/sales-page-redesign'
      }
    },
    { name: 'opencode', processes: 1, cores: 0.4, memory: 1 * gib, place: { kind: 'opencode' } },
    {
      name: 'workerd',
      processes: 2,
      cores: 0.7,
      memory: 1.7 * gib,
      place: { kind: 'directory', directory: '/home/me/scratch' }
    },
    { name: 'next-server', processes: 1, cores: 0.2, memory: 0.8 * gib, place: { kind: 'vltra' } }
  ]
}
