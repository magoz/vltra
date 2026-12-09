import type { MergesItem, MergesJob, MergesStatus } from '../Merges.ts'

// The box's merges and test runs as `GET /api/vltra/merges` answers them, for the reading's and the
// popover's tests and screenshots: the Aha page v6's two moments (busy at 20:58 UTC, failing at
// 20:36), and idle.

export const mergesNow = Date.UTC(2026, 11, 8, 20, 58)

const second = 1000

const minute = 60 * second

const pull = (repo: string, pr: number) => `https://github.com/${repo}/pull/${pr}`

const jobs = (
  ...entries: ReadonlyArray<readonly [string, MergesJob['state']]>
): ReadonlyArray<MergesJob> => entries.map(([name, state]) => ({ name, state }))

const skipped3 = jobs(
  ['test-history', 'skipped'],
  ['quarantined-tests', 'skipped'],
  ['deploy-production', 'skipped']
)

/** A merge of o-o's, `pr` its pull request. */
const merge = (pr: number, title: string, fields: Partial<MergesItem>): MergesItem => ({
  key: `magoz/o-o#${pr}`,
  repo: 'magoz/o-o',
  kind: 'merge',
  pr,
  title,
  url: pull('magoz/o-o', pr),
  state: 'testing',
  since: mergesNow - minute,
  ...fields
})

/** Deployed `ago` ms before `at`. */
const deployed = (pr: number, title: string, ago: number, at = mergesNow) =>
  merge(pr, title, { state: 'deployed', since: at - ago })

/** Busy: three runs on the box (eight slots), one waiting for a slot, one next to merge. */
export const busyMerges: MergesStatus = {
  at: mergesNow,
  polledAt: mergesNow - 4 * second,
  minter: 'polling',
  slots: { used: 8, cap: 16 },
  full: { used: 2, cap: 2 },
  light: { used: 1, cap: 1 },
  items: [
    merge(850, 'fix(apps): kit lows from #808: digest over the imported kit module', {
      since: mergesNow - 4 * minute,
      run: {
        id: 48158952125,
        class: 'full',
        admitted: true,
        jobs: [
          ...jobs(
            ['quarantine-plan', 'success'],
            ['static', 'running'],
            ['unit', 'running'],
            ['db', 'running'],
            ['e2e (1/2)', 'running'],
            ['e2e (2/2)', 'running']
          ),
          ...skipped3
        ]
      }
    }),
    merge(813, 'feat(apps): pin on first use: any npm spec in package.json', {
      state: 'next-to-merge',
      after: 850,
      since: mergesNow - 13 * minute,
      stages: ['quarantine-plan', 'static', 'unit (…)', 'e2e (…)', 'test']
    }),
    deployed(848, "test(schedules): no zone's wall date goes back across an offset change", minute),
    deployed(847, 'test(sessions): lock tests await their holder through awaitHeld', 8 * minute),
    deployed(
      849,
      "test(models): the mirror's written tables lie in the session-destroy region",
      18 * minute
    ),
    deployed(829, 'feat(sessions): Active card over a server-paged Done card', 31 * minute),
    deployed(789, 'test(sessions): split-broadcast replays show each append atomic', 47 * minute),
    {
      key: 'magoz/prata@48160607302',
      repo: 'magoz/prata',
      kind: 'pr',
      pr: 50,
      title: 'Reminders PR 1: Web Push core and keys',
      url: 'https://github.com/magoz/prata/actions/runs/48160607302',
      state: 'testing',
      since: mergesNow - 3 * minute,
      run: {
        id: 48160607302,
        class: 'full',
        admitted: true,
        jobs: jobs(
          ['static', 'success'],
          ['rpc', 'success'],
          ['db', 'success'],
          ['unit', 'success'],
          ['extension-e2e', 'running'],
          ['playwright (all)', 'running'],
          ['test', 'queued']
        )
      }
    },
    {
      key: 'magoz/o-o@48160447163',
      repo: 'magoz/o-o',
      kind: 'main',
      title: "test(schedules): no zone's wall date goes back across an offset change (#848)",
      url: 'https://github.com/magoz/o-o/actions/runs/48160447163',
      state: 'smoke-testing',
      since: mergesNow - 3 * minute,
      mergeOf: 848,
      run: {
        id: 48160447163,
        class: 'light',
        admitted: true,
        jobs: jobs(['e2e-dev-smoke', 'running']),
        workflow: 'dev-smoke'
      }
    },
    {
      key: 'magoz/o-o@48160709001',
      repo: 'magoz/o-o',
      kind: 'pr',
      pr: 852,
      title: "fix(sessions): a page load retry the app's late reload replaced is cut too",
      url: 'https://github.com/magoz/o-o/actions/runs/48160709001',
      state: 'waiting-slot',
      since: mergesNow - 4 * minute,
      run: {
        id: 48160709001,
        class: 'light',
        admitted: false,
        jobs: [],
        workflow: 'fast',
        stages: ['fast-static', 'fast-unit', 'fast-db']
      }
    }
  ]
}

export const failingNow = Date.UTC(2026, 11, 8, 20, 36)

/**
 * Failing: two merges failed (a conflict, GitHub's 404), one stuck (its gate run never picked up),
 * one deploying, one starting again.
 */
export const failingMerges: MergesStatus = {
  at: failingNow,
  polledAt: failingNow - 3 * second,
  slots: { used: 0, cap: 16 },
  full: { used: 1, cap: 2 },
  light: { used: 0, cap: 1 },
  items: [
    merge(850, 'fix(apps): kit lows from #808: digest over the imported kit module', {
      state: 'failed',
      since: failingNow - 18 * second,
      failedAt: 'prepare',
      failure: 'merge conflict',
      cause:
        'the merge conflicts in docs/review-findings.md › merge the base into the PR, push, review, queue again'
    }),
    merge(849, "test(models): the mirror's written tables lie in the session-destroy region", {
      state: 'deploying',
      since: failingNow - 7 * minute,
      run: {
        id: 48154181115,
        class: 'full',
        admitted: true,
        jobs: [
          ...jobs(
            ['quarantine-plan', 'success'],
            ['static', 'success'],
            ['unit', 'success'],
            ['db', 'success'],
            ['e2e (1/2)', 'success'],
            ['e2e (2/2)', 'success'],
            ['test', 'success'],
            ['e2e', 'queued'],
            ['test-history', 'queued']
          ),
          ...jobs(['quarantined-tests', 'skipped'], ['models', 'skipped'], ['deploy', 'skipped'])
        ]
      }
    }),
    merge(848, "test(schedules): no zone's wall date goes back across an offset change", {
      state: 'failed',
      since: failingNow - 8 * second,
      failedAt: 'gate',
      failure: 'GitHub 404',
      cause: 'a flake: queue it again'
    }),
    // Its gate run never picked up by the box (merge-queue's `stalled`).
    merge(855, 'fix(chat): the composer keeps its draft across a reload', {
      state: 'stuck',
      since: failingNow - 12 * minute,
      run: { id: 48379123023, class: 'full', admitted: false, jobs: [], status: 'queued' },
      history: [
        { at: failingNow - 12 * minute, what: 'gate run 48379123023' },
        {
          at: failingNow - 2 * minute,
          what: 'gate run 48379123023 not picked up by box in 10 min: cancel it and queue it again'
        }
      ]
    }),
    merge(847, 'test(sessions): lock tests await their holder through awaitHeld', {
      state: 'starting',
      since: failingNow - 6 * second,
      history: [
        {
          at: failingNow - 7 * minute,
          what: 'queued (normal) again after failed at gate: GitHub 404'
        },
        { at: failingNow - 6 * second, what: 'its turn: gating' }
      ]
    }),
    deployed(
      829,
      'feat(sessions): Active card over a server-paged Done card',
      6 * minute,
      failingNow
    ),
    deployed(
      789,
      'test(sessions): split-broadcast replays show each append atomic',
      23 * minute,
      failingNow
    )
  ]
}

/** Idle: nothing runs, waits or merged this hour. */
export const idleMerges: MergesStatus = {
  at: mergesNow,
  polledAt: mergesNow - 5 * second,
  slots: { used: 0, cap: 16 },
  full: { used: 0, cap: 2 },
  light: { used: 0, cap: 1 },
  items: []
}
