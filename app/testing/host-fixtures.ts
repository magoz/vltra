import { rangeBuckets } from '@/lib/data/vltra/host-history'
import type { HostHistory, HostRange, HostSummary, HostUsage } from '@/lib/data/vltra/types'

// The host's load as `GET /api/vltra/host` and `/host/usage` answer it in component tests.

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
  memoryWaits: { opencode: 0, vltra: 0 },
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
 * One hungry job stalls the machine (10%) on its own: model checkers in their pnpm scope wait on
 * memory; OpenCode and Vltra do not.
 */
export const neighbourStallHost: HostSummary = {
  ...quietHost,
  load: { one: 11.2, five: 10, fifteen: 9 },
  swap: { used: 14 * gib, total: 62 * gib },
  memoryPressure: { some: 10.4, full: 10 },
  memoryWaits: { opencode: 0, vltra: 0 }
}

/** The design's 13:22: load 52 on 32 cores (163%), 21 GB RAM and 13 GB swap in use. */
export const busyHost: HostSummary = {
  ...neighbourStallHost,
  load: { one: 52.2, five: 40, fifteen: 30 },
  memory: { used: 21 * gib, total: 62 * gib },
  swap: { used: 13 * gib, total: 62 * gib }
}

/**
 * The design's 13:22 sample by who: the Effect UI track (a model check waiting on memory 10% and an
 * e2e run with four Chromes, by two subagents), a model chart in another session, the services and
 * a dev server left over for six hours.
 */
export const busyUsage: HostUsage = {
  at: 0,
  cores: 29,
  kinds: [
    { kind: 'model-check', cores: 22, memory: 6.8 * gib },
    { kind: 'test', cores: 5.3, memory: 5.6 * gib },
    { kind: 'service', cores: 1, memory: 3 * gib },
    { kind: 'database', cores: 0.3, memory: 6.7 * gib },
    { kind: 'dev-server', cores: 0, memory: 0.5 * gib }
  ],
  groups: [
    {
      session: { id: 'ses_effect', title: 'EFFECT UI: feat/effect-ui-port' },
      repo: 'o-o',
      branch: 'feat/effect-ui-port',
      directory: '/home/me/dev/repos/o-o-effect-ui-port',
      working: 3,
      cores: 26.3,
      memory: 11.7 * gib,
      commands: [
        {
          kind: 'model-check',
          command: 'pnpm models:check',
          instances: 1,
          browsers: 0,
          agent: 'String-width agent',
          cores: 21,
          memory: 6.1 * gib,
          age: 12 * 60,
          memoryWait: 10.2,
          repo: 'o-o',
          branch: 'tooling/string-width-final',
          directory: '/home/me/dev/repos/o-o-string-width-final'
        },
        {
          kind: 'test',
          command: 'pnpm test:e2e',
          instances: 1,
          browsers: 4,
          agent: 'Test-speed agent',
          cores: 5.3,
          memory: 5.6 * gib,
          age: 3 * 60,
          memoryWait: 0,
          repo: 'o-o',
          branch: 'feat/native-session-runtime-effect-ui',
          directory: '/home/me/dev/repos/o-o-native-session-runtime-effect-ui'
        }
      ]
    },
    {
      session: { id: 'ses_lost', title: 'Lost send ack (agent)' },
      repo: 'o-o',
      branch: 'fix/lost-send-ack',
      directory: '/home/me/dev/repos/o-o-fix-lost-send-ack',
      working: 1,
      cores: 1,
      memory: 0.7 * gib,
      commands: [
        {
          kind: 'model-check',
          command: 'pnpm models:chart',
          instances: 1,
          browsers: 0,
          cores: 1,
          memory: 0.7 * gib,
          age: 60,
          memoryWait: 2,
          repo: 'o-o',
          branch: 'fix/lost-send-ack',
          directory: '/home/me/dev/repos/o-o-fix-lost-send-ack'
        }
      ]
    }
  ],
  services: {
    opencode: { count: 1, cores: 0.8, memory: 1.9 * gib },
    vltra: { count: 1, cores: 0.2, memory: 1.1 * gib },
    databases: { count: 7, cores: 0.3, memory: 6.7 * gib },
    others: { count: 30, cores: 0.1, memory: 0.4 * gib }
  },
  leftovers: [
    {
      kind: 'dev-server',
      command: 'next dev',
      instances: 1,
      browsers: 0,
      cores: 0,
      memory: 0.5 * gib,
      age: 6 * 3600,
      memoryWait: 0,
      repo: 'legendary-10x',
      branch: 'feat/downstream-todos-decisions',
      directory: '/home/me/dev/repos/legendary-10x-feat-downstream-todos-decisions'
    }
  ],
  cost: 4
}

/** `busyUsage` with `count` more sessions' tracks, each a dev server in its own checkout. */
export const crowdedUsage = (count: number): HostUsage => ({
  ...busyUsage,
  groups: [
    ...busyUsage.groups,
    ...Array.from({ length: count }, (_, index) => ({
      session: { id: `ses_dev_${index}`, title: `Dev server ${index}` },
      repo: 'speldosa',
      working: 1,
      cores: 0.1,
      memory: 0.3 * gib,
      commands: [
        {
          kind: 'dev-server' as const,
          command: 'pnpm dev',
          instances: 1,
          browsers: 0,
          cores: 0.1,
          memory: 0.3 * gib,
          memoryWait: 0
        }
      ]
    }))
  ]
})

/**
 * The last `count` buckets of `range` before `now` (all of them by default): 14 cores, then 31 from
 * 13 buckets before `now` (the load past the cores: `models:check`, OpenCode waiting on memory), one
 * spike named.
 */
export const hostHistoryUntil = (
  now: number,
  count?: number,
  range: HostRange = '1h'
): HostHistory => {
  const { size: bucket, count: slots } = rangeBuckets[range]
  const length = count ?? slots
  const last = Math.floor(now / bucket) * bucket
  const first = last - (length - 1) * bucket

  return {
    range,
    bucket,
    count: slots,
    since: first + 5000,
    memoryTotal: 124 * gib,
    buckets: Array.from({ length }, (_, index) => {
      const busy = index >= length - 13

      return {
        at: first + index * bucket,
        cores: busy ? 31 : 14,
        memory: (busy ? 34 : 26) * gib,
        overloaded: busy,
        stalled: busy && index === length - 2
      }
    }),
    spikes: [{ at: last - 10 * bucket, command: 'models:check', cores: 21 }]
  }
}
