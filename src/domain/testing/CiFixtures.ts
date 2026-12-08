import type { CiRun, CiSummary, GateEntry } from '../Ci.ts'

// The box's CI as `GET /api/vltra/ci` answers it, for the indicator's tests and screenshots: two
// full runs and a light one admitted, three waiting, o-o's merge queue, a failed run last.

export const ciNow = Date.UTC(2026, 11, 8, 9, 40)

const minute = 60_000

const run = (fields: Partial<CiRun> & Pick<CiRun, 'repo' | 'id'>): CiRun => ({
  url: `https://github.com/${fields.repo}/actions/runs/${fields.id}`,
  event: 'pull_request',
  branch: `feat/${fields.id}`,
  title: `Run ${fields.id}`,
  class: 'full',
  startedAt: ciNow - 10 * minute,
  jobs: [],
  ...fields
})

/** A pull request in the gate; its stage began when it was last written unless said. */
const gate = (fields: Partial<GateEntry> & Pick<GateEntry, 'pr'>): GateEntry => {
  const updatedAt = fields.updatedAt ?? ciNow - 6 * minute

  return {
    stage: 'waiting',
    outcome: 'active',
    startedAt: ciNow - 20 * minute,
    stageAt: updatedAt,
    dry: false,
    ...fields,
    updatedAt
  }
}

export const busyCi: CiSummary = {
  at: ciNow,
  polledAt: ciNow - 4000,
  running: [
    run({
      repo: 'magoz/o-o',
      id: 101,
      event: 'gate',
      branch: 'gate/pr-820',
      pr: 820,
      title: 'Schedules',
      startedAt: ciNow - 9 * minute,
      runningSince: ciNow - 3 * minute - 12_000,
      jobs: [
        { name: 'static', state: 'success' },
        { name: 'unit (all)', state: 'running' },
        { name: 'db', state: 'success' },
        { name: 'e2e (chromium 1/1)', state: 'running' },
        { name: 'e2e (native-runtime native-singletons 1/1)', state: 'queued' }
      ]
    }),
    run({
      repo: 'magoz/geoplan-neo',
      id: 102,
      pr: 64,
      title: 'Parcel import from GeoPackage',
      startedAt: ciNow - 14 * minute,
      runningSince: ciNow - 5 * minute,
      jobs: [
        { name: 'static', state: 'success' },
        { name: 'unit', state: 'success' },
        { name: 'db', state: 'running' },
        { name: 'e2e', state: 'failure' }
      ]
    }),
    run({
      repo: 'magoz/o-o',
      id: 103,
      pr: 831,
      class: 'light',
      title: 'Agents list virtualization',
      startedAt: ciNow - 2 * minute,
      runningSince: ciNow - minute - 48_000,
      jobs: [{ name: 'fast', state: 'running' }]
    })
  ],
  waiting: [
    run({
      repo: 'magoz/o-o',
      id: 104,
      event: 'push',
      branch: 'main',
      title: 'Inbox filters (#827)',
      startedAt: ciNow - 18 * minute
    }),
    run({
      repo: 'magoz/prata',
      id: 105,
      pr: 212,
      title: 'Ledger export to CSV',
      startedAt: ciNow - 12 * minute
    }),
    run({
      repo: 'magoz/o-o',
      id: 106,
      event: 'gate',
      branch: 'gate/pr-828',
      pr: 828,
      title: 'Dropbox follow-up',
      startedAt: ciNow - 6 * minute
    })
  ],
  failed: true,
  latestFailure: {
    repo: 'magoz/o-o',
    id: 99,
    url: 'https://github.com/magoz/o-o/actions/runs/99',
    event: 'pull_request',
    branch: 'feat/browser-run',
    pr: 829,
    title: 'Browser run timeouts',
    at: ciNow - 29 * minute,
    job: 'e2e (chromium)',
    step: 'Run e2e',
    test: 'e2e/browser-run-runner.chromium.test.ts:88 › stops waiting when a navigation ends',
    message: 'expected 5054 to be less than 5000'
  },
  box: {
    slots: { used: 9, cap: 16 },
    full: { used: 2, cap: 2 },
    light: { used: 1, cap: 1 },
    cpu: { avg10: 9.4, avg60: 12.2, avg300: 18 },
    memory: { avg10: 0.4, avg60: 6.1, avg300: 7.7 },
    swap: { used: 18 * 2 ** 30, total: 32 * 2 ** 30 }
  },
  mergeQueue: {
    repo: 'magoz/o-o',
    entries: [
      gate({ pr: 820, title: 'Schedules', stage: 'gate', updatedAt: ciNow - 3 * minute }),
      gate({ pr: 828, title: 'Dropbox follow-up' }),
      gate({ pr: 830, title: 'Kit', startedAt: ciNow - 4 * minute, updatedAt: ciNow - 4 * minute }),
      gate({ pr: 827, title: 'Inbox filters', stage: 'deploy', updatedAt: ciNow - 18 * minute }),
      gate({
        pr: 825,
        title: 'Voice reconnect',
        stage: 'gate',
        outcome: 'failed',
        detail: 'FAIL ci: run 47 failed',
        updatedAt: ciNow - 25 * minute
      })
    ]
  }
}

/** Nothing running or waiting, the last run passed, no merge gate here. */
export const quietCi: CiSummary = {
  at: ciNow,
  polledAt: ciNow - 4000,
  running: [],
  waiting: [],
  failed: false,
  box: {
    slots: { used: 0, cap: 16 },
    full: { used: 0, cap: 2 },
    light: { used: 0, cap: 1 },
    cpu: { avg10: 0.2, avg60: 1, avg300: 2 },
    memory: { avg10: 0, avg60: 0, avg300: 0.1 }
  }
}
