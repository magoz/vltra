import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import { fromQueue, loadMerges } from '@/lib/data/vltra/merges'
import {
  contractStatus,
  liveStatus,
  makeFakeMergeQueue
} from '@/lib/services/merge-queue/testing/fake-merge-queue'
import { DeployWatch, GateOutcome } from '@/lib/services/merge-queue/wire'
import type {
  BoxCounts,
  BoxFailure,
  QueueItem,
  QueueEntry,
  QueueMerge,
  QueueRun,
  Status,
  TmEntry
} from '@/lib/services/merge-queue/wire'

const now = 1_796_764_660_000

const minute = 60_000

const failed = GateOutcome.cases.Failed.make

const watching = DeployWatch.cases.Watching.make

const watched = DeployWatch.cases.Watched.make

/** A `merge-queue` entry of o-o's, waiting, queued a minute ago; `fields` move it on. */
const entry = (pr: number, fields: Partial<QueueEntry> = {}): QueueEntry => ({
  pr,
  title: `feat: change ${pr}`,
  stage: 'waiting',
  outcome: 'active',
  startedAt: now - minute,
  stageAt: now - minute,
  updatedAt: now - minute,
  dry: false,
  repo: 'magoz/o-o',
  id: `o-o-${pr}`,
  source: 'merge-queue',
  state: 'waiting',
  gateStage: 'queued',
  ...fields
})

/** A gating entry: its gate run dispatched (its id `run`s). */
const gating = (pr: number, fields: Partial<QueueEntry> = {}) =>
  entry(pr, {
    stage: 'gate',
    state: 'running',
    gateStage: 'gate',
    stageAt: now - 5 * minute,
    ...fields
  })

/** An admitted o-o run of a pull request, started two minutes ago, its jobs on the box. */
const run = (id: number, fields: Partial<QueueRun> = {}): QueueRun => ({
  kind: 'run',
  position: 1,
  state: 'admitted',
  repo: 'magoz/o-o',
  id,
  url: `https://github.com/magoz/o-o/actions/runs/${id}`,
  lane: 'full',
  event: 'pull_request',
  branch: 'feat/x',
  title: `run ${id}`,
  startedAt: now - 2 * minute,
  runningSince: now - minute,
  jobs: [
    { name: 'static', state: 'success' },
    { name: 'unit', state: 'running' }
  ],
  ...fields
})

/** A merge with no run yet, placed in the queue. */
const queued = (pr: number, fields: Partial<QueueMerge> = {}): QueueMerge => ({
  kind: 'merge',
  position: 2,
  state: 'waiting',
  repo: 'magoz/o-o',
  pr,
  entry: `o-o-${pr}`,
  queuedAt: now - 3 * minute,
  detail: "next in magoz/o-o's merge queue",
  ...fields
})

const counts: BoxCounts = {
  slots: { used: 2, cap: 16 },
  full: { used: 1, cap: 2 },
  light: { used: 0, cap: 1 }
}

const status = (
  entries: ReadonlyArray<QueueEntry | TmEntry>,
  items: ReadonlyArray<QueueItem> = [],
  latestFailure?: BoxFailure
): Status => ({
  version: '0.0.0',
  updatedAt: now,
  queues: [{ repo: 'magoz/o-o', entries }],
  box: { box: counts, latestFailure },
  queue: { asOf: now - 13_000, minter: 'polling', items },
  unreadable: 0
})

const states = (input: Status) => fromQueue(input, now).items.map(item => [item.key, item.state])

describe('fromQueue', () => {
  it("the listener's budgets, as RUNNERS reads them (merge-queue#36)", () => {
    const budgets = {
      heavy: { used: 5, cap: 11 },
      reserve: 6,
      light: { used: 2, cap: 3 },
      tail: { used: 0, cap: 2 }
    }

    const input = status([])

    expect(fromQueue(input, now).budgets).toBeUndefined()
    expect(
      fromQueue({ ...input, box: { box: { ...counts, listener: budgets } } }, now)
    ).toMatchObject({ budgets, full: counts.full, light: counts.light })
  })

  it.effect("lists merge-queue's answer on the box (21:32 UTC, 2026-12-08), nothing queued", () =>
    Effect.gen(function* () {
      const live = yield* liveStatus
      const merges = fromQueue(live, live.updatedAt)

      expect(merges).toMatchObject({
        at: live.updatedAt,
        polledAt: 1796765549000,
        slots: { used: 1, cap: 16 },
        full: { cap: 2 },
        light: { cap: 1 }
      })
      expect(merges.items.map(item => [item.key, item.kind, item.state])).toEqual([
        ['magoz/o-o#813', 'merge', 'failed'],
        ['magoz/o-o#850', 'merge', 'deployed'],
        ['magoz/o-o#848', 'merge', 'deployed'],
        ['magoz/o-o#847', 'merge', 'deployed'],
        ['magoz/o-o#849', 'merge', 'deployed'],
        ['magoz/o-o@48164499713', 'main', 'failed']
      ])
      // A long detail is all cause: its head is not a few words.
      expect(merges.items[0]).toMatchObject({
        failedAt: 'gate',
        cause:
          'gate run 48161925457 failure: e2e did not succeed: see the run on GitHub; fix, push, review, queue again (a flake: queue again)'
      })
      expect(merges.items[0]?.failure).toBeUndefined()
      // `main`'s failed run of seven minutes before: its job not read yet.
      expect(merges.items[5]).toMatchObject({ failedAt: 'a job', since: 1796765146000 })
    })
  )

  it.effect("reads merge-queue's contract: the queue's order, a gate run as its merge", () =>
    Effect.gen(function* () {
      const { queue } = yield* contractStatus

      const merges = fromQueue(
        {
          version: '0.0.0',
          updatedAt: now,
          queues: [
            {
              repo: 'magoz/o-o',
              entries: [
                gating(813, { id: 'o-o-813-mxf6abcd' }),
                entry(850, { id: 'o-o-850-mxf6abcd' })
              ]
            },
            {
              repo: 'magoz/prata',
              entries: [gating(854, { id: 'prata-854-mxf6abcd', repo: 'magoz/prata' })]
            }
          ],
          box: { box: counts },
          queue,
          unreadable: 0
        },
        now
      )

      expect(merges.polledAt).toBe(1796764647000)
      expect(
        merges.items.map(item => [item.key, item.kind, item.state, item.pr, item.title])
      ).toEqual([
        ['magoz/o-o#813', 'merge', 'testing', 813, 'feat: change 813'],
        ['magoz/o-o@48162926113', 'pr', 'testing', 851, 'Fix issue 851'],
        // A gate run no entry of merge-queue's holds (tm.sh's): a merge still.
        ['magoz/o-o@48162935403', 'merge', 'testing', 852, undefined],
        // The box listener's runs (merge-queue#29), no branch or title read yet.
        ['magoz/o-o@48500000001', 'other', 'testing', undefined, undefined],
        ['magoz/o-o@48500000003', 'other', 'testing', undefined, undefined],
        // A pull request's run whose number is not read yet: its branch.
        ['magoz/geoplan-neo@48163000001', 'other', 'waiting-slot', undefined, 'feat/layers'],
        ['magoz/o-o@48163000002', 'main', 'waiting-slot', undefined, undefined],
        ['magoz/o-o@48500000002', 'other', 'waiting-slot', undefined, undefined],
        ['magoz/o-o@48500000004', 'other', 'waiting-slot', undefined, undefined],
        // A gate run the box never picked up (merge-queue#25).
        ['magoz/geoplan-neo@48150000000', 'merge', 'stuck', 861, "PR 861's title"],
        // Not listed by the minter yet: among the waiting.
        ['magoz/prata#854', 'merge', 'waiting-slot', 854, 'feat: change 854'],
        // A gate run stalled on the listener, its repository left out (merge-queue#32).
        ['magoz/eat@48180000000', 'merge', 'stuck', 862, "PR 862's title"],
        ['magoz/o-o#850', 'merge', 'next-to-merge', 850, "PR 850's title"],
        // An urgent merge with no run yet.
        ['magoz/o-o#857', 'merge', 'next-to-merge', 857, "PR 857's title"]
      ])
      // The box's listener, running (merge-queue#29), a repository it left out (#32).
      expect(merges.listener).toEqual({
        state: 'running',
        at: 1796764660000,
        skipped: [{ repo: 'magoz/eat', why: 'scale set eat-gate: not found (404 Not Found)' }]
      })
      // Its workflow, its file's stages, its jobs; its entry's history from the queue's run.
      expect(merges.items[0]?.run).toEqual({
        id: 48161925457,
        class: 'full',
        admitted: true,
        jobs: [
          { name: 'static', state: 'success' },
          { name: 'unit (1/3)', state: 'running' }
        ],
        status: 'in_progress',
        workflow: 'verify',
        stages: ['static', 'unit (…)', 'test']
      })
      // A merge with no run yet: its gate workflow's stages at the base's tip (merge-queue#21).
      expect(merges.items[12]?.stages).toEqual(['static', 'test'])
      expect(merges.items[13]?.stages).toBeUndefined()
      expect(merges.items[0]?.history?.map(event => event.what)).toEqual([
        'queued (normal) again after failed at gate: run gone (404)',
        'its turn: gating',
        'gate run 48161925457'
      ])
      expect(merges.items[13]?.history).toEqual([{ at: 1796764000857, what: 'queued (urgent)' }])
      // Older items (and entries) carry neither: absent.
      expect(merges.items[1]?.run?.stages).toBeUndefined()
      expect(merges.items[12]?.history).toBeUndefined()
      expect(merges.items[1]?.run?.class).toBe('light')
      expect(merges.items[12]).toMatchObject({ after: 813, since: 1796764000850 })
      // Admitted, no job started: its age from GitHub's start.
      expect(merges.items[1]?.since).toBe(1796764474000)
    })
  )

  it('keeps a merge past its gate as one item with its gate run still on the box', () => {
    expect(
      fromQueue(
        status(
          [
            gating(849, { gateStage: 'checks', stageAt: now - 2 * minute }),
            gating(848, { gateStage: 'landing' })
          ],
          [run(11, { event: 'gate', branch: 'gate/pr-849', pr: 849, entry: 'o-o-849' })]
        ),
        now
      ).items
    ).toMatchObject([
      { key: 'magoz/o-o#849', state: 'checking', since: now - 2 * minute, run: { id: 11 } },
      { key: 'magoz/o-o#848', state: 'landing' }
    ])
  })

  it('says a merge with no run yet: next to merge after the one it waits for, or starting', () => {
    const merges = fromQueue(
      status(
        [gating(852, { gateStage: 'preparing' }), entry(853), entry(855)],
        [
          queued(852, { state: 'preparing', detail: 'preparing its gate' }),
          queued(853, { detail: "waits for #852's gate in magoz/o-o" }),
          queued(855, { detail: 'waits for #849 (landing) in magoz/o-o' })
        ]
      ),
      now
    )

    expect(merges.items.map(item => [item.key, item.state, item.after])).toEqual([
      ['magoz/o-o#852', 'starting', undefined],
      ['magoz/o-o#853', 'next-to-merge', 852],
      ['magoz/o-o#855', 'next-to-merge', 849]
    ])
    expect(merges.items[0]?.since).toBe(now - 5 * minute)
  })

  it('reads a failed gate: where, its own words, one line of cause; a refusal in words', () => {
    const [gateFailure, refusal] = fromQueue(
      status([
        entry(848, {
          state: 'ended',
          stage: 'gate',
          outcome: 'failed',
          gateStage: 'done',
          updatedAt: now - 8000,
          result: failed({ stage: 'gate', detail: 'GitHub 404: a flake: queue it again' })
        }),
        entry(813, {
          state: 'ended',
          outcome: 'failed',
          gateStage: 'done',
          result: GateOutcome.cases.Refused.make({
            reason: 'MERGE_CONFLICT',
            detail:
              'the merge conflicts in docs/a.md: merge the base into the PR, push, queue again'
          })
        })
      ]),
      now
    ).items

    expect(gateFailure).toMatchObject({
      state: 'failed',
      since: now - 8000,
      failedAt: 'gate',
      failure: 'GitHub 404',
      cause: 'a flake: queue it again'
    })
    expect(refusal).toMatchObject({
      failedAt: 'prepare',
      failure: 'merge conflict',
      cause: 'the merge conflicts in docs/a.md › merge the base into the PR, push, queue again'
    })
  })

  it("the base's other required checks: waited for, a red one named (merge-queue#38)", () => {
    const red = [{ name: 'districts-release', state: 'failure' }]

    const refusalDetail = [
      "the base's rules require districts-release failure on the head, and it failed: fix or",
      're-run it, then queue it again'
    ].join(' ')

    const [waiting, refused, unread, gateFailed, neverReported] = fromQueue(
      status([
        gating(860, {
          gateStage: 'required',
          stageAt: now - 2 * minute,
          requiredChecks: [{ name: 'districts-release', state: 'pending' }]
        }),
        entry(861, {
          state: 'ended',
          outcome: 'failed',
          gateStage: 'done',
          requiredChecks: red,
          result: GateOutcome.cases.Refused.make({
            reason: 'REQUIRED_CHECK_FAILED',
            detail: refusalDetail
          })
        }),
        // Its checks' states not sent: the reason in words, merge-queue's detail as cause.
        entry(862, {
          state: 'ended',
          outcome: 'failed',
          gateStage: 'done',
          result: GateOutcome.cases.Refused.make({
            reason: 'REQUIRED_CHECK_FAILED',
            detail: refusalDetail
          })
        }),
        entry(863, {
          state: 'ended',
          stage: 'gate',
          outcome: 'failed',
          gateStage: 'done',
          requiredChecks: red,
          result: failed({
            stage: 'required',
            detail: 'required check districts-release failure failed on the head'
          })
        }),
        entry(864, {
          state: 'ended',
          stage: 'gate',
          outcome: 'failed',
          gateStage: 'done',
          requiredChecks: [{ name: 'districts-release', state: 'missing' }],
          result: failed({
            stage: 'required',
            detail:
              'districts-release never reported on the head (a workflow skipped by a paths: …)'
          })
        })
      ]),
      now
    ).items

    expect(waiting).toMatchObject({
      key: 'magoz/o-o#860',
      state: 'waiting-required',
      since: now - 2 * minute,
      requiredChecks: [{ name: 'districts-release', state: 'pending' }]
    })
    expect(refused).toMatchObject({
      failedAt: 'prepare',
      failure: 'required check',
      cause: 'districts-release failed on the head › fix or re-run it, then queue it again'
    })
    expect(unread).toMatchObject({
      failedAt: 'prepare',
      failure: 'required check',
      cause:
        "the base's rules require districts-release failure on the head, and it failed › fix or re-run it, then queue it again"
    })
    expect(gateFailed).not.toHaveProperty('failure')
    expect(gateFailed).toMatchObject({
      failedAt: 'required checks',
      cause: 'districts-release failed on the head'
    })
    // Never reported, not red: merge-queue's words, its hint among them.
    expect(neverReported).not.toHaveProperty('failure')
    expect(neverReported).toMatchObject({
      failedAt: 'required checks',
      cause: 'districts-release never reported on the head (a workflow skipped by a paths: …)'
    })
  })

  it('leaves out a cancelled merge and a dry run; their gate runs are listed as they are', () => {
    expect(
      states(
        status(
          [
            entry(1, { state: 'cancelled' }),
            entry(2, {
              state: 'ended',
              gateStage: 'done',
              result: GateOutcome.cases.DryPassed.make({})
            })
          ],
          [run(31, { event: 'gate', branch: 'gate/pr-1', pr: 1, entry: 'o-o-1' })]
        )
      )
    ).toEqual([['magoz/o-o@31', 'testing']])
  })

  it('reads a gate run the box never picked up (merge-queue#25 `stalled`) as stuck', () => {
    const merges = fromQueue(
      status(
        [gating(7, { stageAt: now - 12 * minute })],
        [
          run(71, { state: 'stalled', event: 'gate', pr: 7, entry: 'o-o-7', jobs: [] }),
          run(72, { state: 'stalled', event: 'gate', branch: 'gate/pr-8', pr: 8, jobs: [] })
        ]
      ),
      now
    ).items

    expect(merges.map(item => [item.key, item.state, item.since])).toEqual([
      // Its age from its gate stage's start, the dispatch.
      ['magoz/o-o#7', 'stuck', now - 12 * minute],
      // One no entry holds (tm.sh's) too.
      ['magoz/o-o@72', 'stuck', now - 2 * minute]
    ])
  })

  it("lists a skipped run only as its merge's", () => {
    expect(
      states(
        status(
          [gating(5)],
          [
            run(41, { state: 'skipped', event: 'gate', pr: 5, entry: 'o-o-5' }),
            run(42, { state: 'skipped' })
          ]
        )
      )
    ).toEqual([['magoz/o-o#5', 'testing']])
  })

  it("follows a merge's deploy: deploying, smoke-testing, deployed, failed, merged", () => {
    const merged = GateOutcome.cases.Merged.make({ sha: 'abc', gateRun: 1 })
    const ended = { state: 'ended', gateStage: 'done', result: merged } as const

    expect(
      fromQueue(
        status([
          entry(1, {
            ...ended,
            stage: 'deploy',
            deploy: watching({ since: now - 3 * minute, run: 41 })
          }),
          entry(2, {
            ...ended,
            stage: 'smoke',
            deploy: watching({ since: now - minute, run: null })
          }),
          entry(3, {
            ...ended,
            stage: 'smoke',
            outcome: 'passed',
            deploy: watched({
              endedAt: now - 4 * minute,
              outcome: { run: 7, conclusion: 'success', smoke: 'success', detail: 'fine' }
            })
          }),
          entry(4, {
            ...ended,
            stage: 'smoke',
            outcome: 'failed',
            deploy: watched({
              endedAt: now - 2 * minute,
              outcome: { run: 8, conclusion: 'success', smoke: 'failure', detail: 'smoke failure' }
            })
          }),
          entry(5, { ...ended, stage: 'merged', outcome: 'passed' })
        ]),
        now
      ).items
    ).toMatchObject([
      { key: 'magoz/o-o#1', state: 'deploying', since: now - 3 * minute },
      { key: 'magoz/o-o#2', state: 'smoke-testing' },
      { key: 'magoz/o-o#3', state: 'deployed', since: now - 4 * minute },
      { key: 'magoz/o-o#4', state: 'failed', failedAt: 'smoke', cause: 'smoke failure' },
      { key: 'magoz/o-o#5', state: 'merged' }
    ])
  })

  it('lists a PR once, its newest entry (a queue lists it first)', () => {
    expect(
      states(
        status([
          entry(847),
          entry(847, {
            id: 'o-o-847-old',
            state: 'ended',
            outcome: 'failed',
            gateStage: 'done',
            result: failed({ stage: 'gate', detail: 'GitHub 404' })
          })
        ])
      )
    ).toEqual([['magoz/o-o#847', 'next-to-merge']])
  })

  it("reads tm.sh's entries by their stage and outcome", () => {
    const tm = (pr: number, fields: Partial<TmEntry>): TmEntry => ({
      pr,
      stage: 'gate',
      outcome: 'active',
      startedAt: now - minute,
      stageAt: now - minute,
      updatedAt: now - minute,
      dry: false,
      repo: 'magoz/o-o',
      source: 'tm.sh',
      ...fields
    })

    expect(
      fromQueue(
        status([
          tm(1, {}),
          tm(2, { stage: 'waiting' }),
          tm(3, { stage: 'smoke', outcome: 'passed' }),
          tm(4, { stage: 'deploy', outcome: 'failed', detail: 'deploy-production failure' }),
          tm(5, { stage: 'gate', outcome: 'stopped' })
        ]),
        now
      ).items.map(item => [item.key, item.state, item.failedAt])
    ).toEqual([
      ['magoz/o-o#1', 'starting', undefined],
      ['magoz/o-o#2', 'next-to-merge', undefined],
      ['magoz/o-o#3', 'deployed', undefined],
      ['magoz/o-o#4', 'failed', 'deploy']
    ])
  })

  it("reads main's smoke run as smoke-testing, by its workflow", () => {
    expect(
      states(
        status(
          [],
          [
            run(1, { event: 'push', branch: 'main', workflow: 'dev-smoke' }),
            run(2, { event: 'push', branch: 'main', workflow: 'verify' }),
            run(3, { event: 'push', branch: 'main', workflow: 'dev-smoke', state: 'waiting' }),
            // The word, not a name holding it.
            run(4, { event: 'push', branch: 'main', workflow: 'smokey-check' }),
            run(5, { event: 'push', branch: 'main', workflow: 'smoke_test' }),
            run(6, { event: 'push', branch: 'main', workflow: 'Smoke' })
          ]
        )
      )
    ).toEqual([
      ['magoz/o-o@1', 'smoke-testing'],
      ['magoz/o-o@2', 'testing'],
      ['magoz/o-o@3', 'waiting-slot'],
      ['magoz/o-o@4', 'testing'],
      ['magoz/o-o@5', 'smoke-testing'],
      ['magoz/o-o@6', 'smoke-testing']
    ])
  })

  it("passes on an entry's history, its own over its run's", () => {
    const history = [{ at: now - minute, what: 'queued (normal)' }]

    const [merge] = fromQueue(
      status(
        [gating(5, { history })],
        [
          run(41, {
            event: 'gate',
            pr: 5,
            entry: 'o-o-5',
            history: [{ at: now, what: 'gate run 41' }]
          })
        ]
      ),
      now
    ).items

    expect(merge?.history).toEqual(history)
  })

  it("names main's run by the merge it tests", () => {
    expect(
      fromQueue(
        status(
          [
            entry(850, {
              title: 'fix(apps): kit lows from #808: digest over the imported kit module',
              state: 'ended',
              gateStage: 'done',
              result: GateOutcome.cases.Merged.make({ sha: 'abc', gateRun: 1 })
            })
          ],
          [
            run(1, { event: 'push', branch: 'main', title: 'fix: zones (#848)' }),
            run(2, { event: 'push', branch: 'main', title: 'fix(apps): kit lows from #808: dig…' })
          ]
        ),
        now
      ).items.map(item => [item.key, item.mergeOf])
    ).toEqual([
      ['magoz/o-o@1', 848],
      ['magoz/o-o@2', 850],
      ['magoz/o-o#850', undefined]
    ])
  })

  it("lists main's failure of the last hour, unless main tests again", () => {
    const failure: BoxFailure = {
      repo: 'magoz/o-o',
      id: 9,
      url: 'https://github.com/magoz/o-o/actions/runs/9',
      event: 'push',
      branch: 'main',
      title: 'fix: zones (#848)',
      at: now - 10 * minute,
      job: 'e2e (chromium)',
      step: 'Run tests',
      test: 'e2e/zones.spec.ts:12',
      message: 'Timed out'
    }

    expect(fromQueue(status([], [], failure), now).items).toEqual([
      {
        key: 'magoz/o-o@9',
        repo: 'magoz/o-o',
        kind: 'main',
        title: 'fix: zones (#848)',
        url: 'https://github.com/magoz/o-o/actions/runs/9',
        state: 'failed',
        since: now - 10 * minute,
        failedAt: 'e2e (chromium)',
        failure: 'Run tests',
        cause: 'e2e/zones.spec.ts:12 › Timed out',
        mergeOf: 848
      }
    ])
    expect(states(status([], [], { ...failure, at: now - 61 * minute }))).toEqual([])
    expect(
      states(
        status(
          [],
          [run(10, { state: 'waiting', event: 'push', branch: 'main', startedAt: now - minute })],
          failure
        )
      )
    ).toEqual([['magoz/o-o@10', 'waiting-slot']])
  })

  it('puts values it does not know into words, and passes on what it left out', () => {
    const merges = fromQueue(
      {
        ...status(
          [
            gating(1, { gateStage: 'verifying', stage: 'gate' }),
            entry(2, {
              state: 'ended',
              outcome: 'failed',
              gateStage: 'done',
              result: GateOutcome.cases.Refused.make({ reason: 'BASE_LOCKED', detail: 'locked' })
            }),
            entry(3, {
              state: 'ended',
              outcome: 'failed',
              gateStage: 'done',
              result: failed({ stage: 'verifying', detail: 'no' })
            })
          ],
          [
            run(11, { state: 'parked', jobs: [{ name: 'unit', state: 'timed_out' }] }),
            queued(4, { state: 'held' })
          ]
        ),
        unreadable: 2
      },
      now
    )

    expect(merges.items.map(item => [item.key, item.state, item.failedAt, item.failure])).toEqual([
      // Not admitted: waiting for a slot.
      ['magoz/o-o@11', 'waiting-slot', undefined, undefined],
      ['magoz/o-o#4', 'next-to-merge', undefined, undefined],
      // A gate stage it does not know: the view's stage says it.
      ['magoz/o-o#1', 'starting', undefined, undefined],
      ['magoz/o-o#2', 'failed', 'prepare', 'base locked'],
      ['magoz/o-o#3', 'failed', 'verifying', undefined]
    ])
    expect(merges.items[0]?.run?.jobs).toEqual([{ name: 'unit', state: 'other' }])
    expect(merges).toMatchObject({ minter: 'polling', unreadable: 2 })
    expect(fromQueue(status([]), now).unreadable).toBeUndefined()
  })

  it('lists the merges alone where no minter runs: no slots, runners or runs', () => {
    const { box: _box, queue: _queue, ...queuesOnly } = status([gating(1), entry(2)])
    const merges = fromQueue(queuesOnly, now)

    expect(merges.slots).toBeUndefined()
    expect(merges.polledAt).toBeUndefined()
    expect(merges.items.map(item => [item.state, item.after])).toEqual([
      ['starting', undefined],
      ['next-to-merge', undefined]
    ])
  })
})

describe('loadMerges', () => {
  it.effect("reads merge-queue's status now", () =>
    Effect.gen(function* () {
      const fake = yield* makeFakeMergeQueue(yield* liveStatus)
      const merges = yield* loadMerges.pipe(Effect.provide(fake.layer))

      expect(merges.items.map(item => item.key)).toContain('magoz/o-o#813')
      expect(yield* fake.reads).toBe(1)
    })
  )

  it.effect('fails while merge-queue is down', () =>
    Effect.gen(function* () {
      const fake = yield* makeFakeMergeQueue(undefined)
      const error = yield* Effect.flip(loadMerges.pipe(Effect.provide(fake.layer)))

      expect(error._tag).toBe('MergeQueueUnavailableError')
    })
  )
})
