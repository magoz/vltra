import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'
import { TestClock } from 'effect/testing'
import {
  Ci,
  CiLive,
  latestFinished,
  minterConfig,
  parseEnv,
  parseRunKeys
} from '@/lib/data/vltra/ci'
import {
  annotationsPath,
  finishedListPath,
  jobListPath,
  runListPath,
  runnerListPath,
  runPath
} from '@/lib/data/vltra/ci-github'
import type { GitHubJob, GitHubRun } from '@/lib/data/vltra/ci-github'
import { makeFakeCiFiles } from '@/lib/services/ci-files/testing/fake-ci-files'
import type { FakeCiFiles } from '@/lib/services/ci-files/testing/fake-ci-files'
import type { MinterState } from '@/lib/services/ci-files/service'
import { makeFakeGitHub } from '@/lib/services/github/testing/fake-github'
import type { FakeGitHub } from '@/lib/services/github/testing/fake-github'
import { makeFakeHost, quietHost } from '@/lib/services/host/testing/fake-host'

const now = Date.UTC(2026, 11, 8, 10, 0, 0)

const minute = 60_000

const iso = (time: number) => new Date(time).toISOString()

const config = [
  "CI_REPOS='magoz/o-o magoz/geoplan-neo'",
  'CI_DEMAND_LABEL=box',
  'CI_LIGHT_LABEL=box-light',
  'CI_FULL_RUNS=2',
  'CI_FAST_RUNS=1',
  'CI_SLOTS=16',
  'CI_NAME_PREFIX=box',
  "CI_DNS='1.1.1.1 9.9.9.9'  # public resolvers"
].join('\n')

const run = (id: number, fields: Partial<GitHubRun> = {}): GitHubRun => ({
  id,
  display_title: `Run ${id}`,
  event: 'pull_request',
  status: 'in_progress',
  conclusion: null,
  head_branch: `feat/${id}`,
  run_attempt: 1,
  run_started_at: iso(now - 10 * minute),
  updated_at: iso(now - minute),
  html_url: `https://github.com/magoz/o-o/actions/runs/${id}`,
  ...fields
})

const job = (id: number, name: string, fields: Partial<GitHubJob> = {}): GitHubJob => ({
  id,
  name,
  status: 'queued',
  conclusion: null,
  labels: ['self-hosted', 'box', 'run-1'],
  started_at: null,
  completed_at: null,
  ...fields
})

const runs = (list: ReadonlyArray<GitHubRun>) => JSON.stringify({ workflow_runs: list })

const jobs = (list: ReadonlyArray<GitHubJob>) => JSON.stringify({ jobs: list })

const minter = (fields: Partial<MinterState> = {}): MinterState => ({
  config,
  admitted: '[]',
  skipped: '[]',
  fullRuns: '2\n',
  polledAt: now - 5000,
  backoffUntil: undefined,
  ...fields
})

// o-o: the gate's run 1 admitted (static passed, unit running, e2e queued, a hosted job), PR 2
// waiting, PR 3 skipped, run 4 on GitHub's runners (foreign); geoplan-neo: PR 5 waiting, listed in
// two lists.
const gateRun = run(1, {
  event: 'workflow_dispatch',
  head_branch: 'gate/pr-821',
  display_title: 'verify',
  run_started_at: iso(now - 20 * minute)
})

const gateJobs = [
  job(11, 'static', {
    status: 'completed',
    conclusion: 'success',
    started_at: iso(now - 8 * minute)
  }),
  job(12, 'unit (all)', { status: 'in_progress', started_at: iso(now - 7 * minute) }),
  job(13, 'e2e (chromium)'),
  job(14, 'quarantine-plan', {
    labels: ['ubuntu-latest'],
    status: 'completed',
    conclusion: 'success'
  })
]

const waitingRun = run(2, { run_started_at: iso(now - 12 * minute), display_title: 'Kit' })

const skippedRun = run(3)

const foreignRun = run(4)

const geoRun = run(5, {
  run_started_at: iso(now - 15 * minute),
  html_url: 'https://github.com/magoz/geoplan-neo/actions/runs/5'
})

const seed = (files: FakeCiFiles) =>
  Effect.gen(function* () {
    yield* files.setMinter(
      minter({
        admitted: '[{"repo":"magoz/o-o","id":1}]',
        skipped: '[{"repo":"magoz/o-o","id":3}]'
      })
    )
    yield* files.setAnswer(runListPath('magoz/o-o', 'queued'), runs([waitingRun, skippedRun]))
    yield* files.setAnswer(runListPath('magoz/o-o', 'pending'), runs([]))
    yield* files.setAnswer(runListPath('magoz/o-o', 'in_progress'), runs([gateRun, foreignRun]))
    yield* files.setAnswer(runListPath('magoz/geoplan-neo', 'queued'), runs([geoRun]))
    yield* files.setAnswer(runListPath('magoz/geoplan-neo', 'in_progress'), runs([geoRun]))
    yield* files.setAnswer(jobListPath('magoz/o-o', 1, 1), jobs(gateJobs))
    yield* files.setAnswer(jobListPath('magoz/o-o', 2, 1), jobs([job(21, 'fast')]))
    yield* files.setAnswer(jobListPath('magoz/o-o', 3, 1), jobs([job(31, 'static')]))
    yield* files.setAnswer(
      jobListPath('magoz/o-o', 4, 1),
      jobs([job(41, 'test', { labels: ['ubuntu-latest'] })])
    )
    yield* files.setAnswer(
      jobListPath('magoz/geoplan-neo', 5, 1),
      jobs([job(51, 'unit', { labels: ['self-hosted', 'box-light', 'run-5'] })])
    )
    // The minter read geoplan-neo's run 5 alone once: its pull request is there.
    yield* files.setAnswer(
      runPath('magoz/geoplan-neo', 5),
      JSON.stringify(run(5, { pull_requests: [{ number: 64 }] }))
    )
    yield* files.setAnswer(
      runnerListPath('magoz/o-o'),
      JSON.stringify({
        runners: [
          { name: 'box-1-1', status: 'online', busy: true },
          { name: 'box-2-1', status: 'online', busy: true },
          { name: 'box-3-1', status: 'online', busy: false },
          { name: 'laptop', status: 'online', busy: true }
        ]
      })
    )
    yield* files.setGateStatuses([
      JSON.stringify({
        version: 1,
        repo: 'magoz/o-o',
        pr: 821,
        head: 'a'.repeat(40),
        title: 'Schedules',
        stage: 'gate',
        outcome: 'running',
        startedAt: (now - 25 * minute) / 1000,
        updatedAt: (now - 20 * minute) / 1000,
        pid: 4242,
        dry: false,
        gateRun: 1
      })
    ])
    yield* files.setCommand(4242, 'bash ./tm.sh 821 aaaa')
  })

const setup = Effect.gen(function* () {
  const files = yield* makeFakeCiFiles
  const github = yield* makeFakeGitHub()
  const host = yield* makeFakeHost()

  yield* TestClock.setTime(now)

  const layer = CiLive.pipe(Layer.provide(Layer.mergeAll(files.layer, github.layer, host.layer)))

  return { files, github, layer }
})

const summary = (layer: Layer.Layer<Ci>) =>
  Effect.flatMap(Ci, ci => ci.summary).pipe(Effect.provide(layer))

const finishedFor = (github: FakeGitHub, repo: string, list: ReadonlyArray<GitHubRun>) =>
  github.setRest(finishedListPath(repo), runs(list))

describe('minterConfig', () => {
  it('reads config.env as the shell sources it, the guard holding full runs at one', () => {
    expect(parseEnv(config).get('CI_DNS')).toBe('1.1.1.1 9.9.9.9')
    expect(minterConfig({ config, fullRuns: '1\n' })).toEqual({
      repos: ['magoz/o-o', 'magoz/geoplan-neo'],
      slots: 16,
      fullRuns: 1,
      fastRuns: 1,
      labels: { full: 'box', light: 'box-light' },
      prefix: 'box'
    })
    // Configured at one, the minter no longer writes `full-runs`: a stale 2 says nothing.
    expect(
      minterConfig({ config: config.replace('CI_FULL_RUNS=2', 'CI_FULL_RUNS=1'), fullRuns: '2\n' })
        .fullRuns
    ).toBe(1)
    expect(minterConfig({ config, fullRuns: undefined }).fullRuns).toBe(2)
    expect(minterConfig({ config: '', fullRuns: undefined })).toMatchObject({
      repos: [],
      fullRuns: 1,
      labels: { full: 'box', light: 'box-light' }
    })
  })

  it('reads the admission state, unreadable as empty', () => {
    expect(parseRunKeys('[{"repo":"magoz/o-o","id":1}]')).toEqual([{ repo: 'magoz/o-o', id: 1 }])
    expect(parseRunKeys('{')).toEqual([])
  })
})

describe('latestFinished', () => {
  const finished = (id: number, conclusion: string, minutesAgo: number) => ({
    repo: 'magoz/o-o',
    run: run(id, { status: 'completed', conclusion, updated_at: iso(now - minutesAgo * minute) })
  })

  it('the latest box run that passed or failed decides the mark; cancelled says nothing', () => {
    const list = [
      finished(1, 'success', 30),
      finished(2, 'failure', 20),
      finished(3, 'cancelled', 1),
      finished(4, 'failure', 2)
    ]

    expect(latestFinished(list, entry => entry.run.id !== 4)).toMatchObject({
      failed: true,
      failure: { run: { id: 2 } }
    })
    expect(
      latestFinished([...list, finished(5, 'success', 5)], entry => entry.run.id !== 4)
    ).toMatchObject({ failed: false, failure: { run: { id: 2 } } })
  })
})

describe('Ci', () => {
  it.effect('answers nothing where no minter runs', () =>
    Effect.gen(function* () {
      const { layer } = yield* setup

      expect(yield* summary(layer)).toEqual(Option.none())
    })
  )

  it.effect("reads the admitted and waiting runs from the minter's answers, no GitHub", () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)

      const ci = Option.getOrThrow(yield* summary(layer))

      expect(ci.running).toEqual([
        {
          repo: 'magoz/o-o',
          id: 1,
          url: 'https://github.com/magoz/o-o/actions/runs/1',
          event: 'gate',
          branch: 'gate/pr-821',
          pr: 821,
          title: 'Schedules',
          class: 'full',
          startedAt: now - 20 * minute,
          runningSince: now - 8 * minute,
          jobs: [
            { name: 'static', state: 'success' },
            { name: 'unit (all)', state: 'running' },
            { name: 'e2e (chromium)', state: 'queued' }
          ]
        }
      ])
      // Oldest first; the skipped and the foreign run left out, geoplan-neo's listed once.
      expect(ci.waiting.map(entry => [entry.repo, entry.id, entry.pr, entry.class])).toEqual([
        ['magoz/geoplan-neo', 5, 64, 'light'],
        ['magoz/o-o', 2, undefined, 'full']
      ])
      expect(ci.box).toEqual({
        slots: { used: 2, cap: 16 },
        full: { used: 1, cap: 2 },
        light: { used: 0, cap: 1 },
        cpu: { avg10: 0, avg60: 0, avg300: 0 },
        memory: { avg10: 0, avg60: 0, avg300: 0 },
        swap: { used: 0, total: quietHost.memory?.swapTotal ?? 0 }
      })
      expect(ci.mergeQueue?.entries.map(entry => [entry.pr, entry.stage, entry.outcome])).toEqual([
        [821, 'gate', 'active']
      ])
      expect(ci.polledAt).toBe(now - 5000)
      // Only what the minter never reads: o-o's pull request 2 (once), the finished runs.
      expect(yield* github.restCalls).toEqual([
        runPath('magoz/o-o', 2),
        finishedListPath('magoz/o-o'),
        finishedListPath('magoz/geoplan-neo')
      ])
    })
  )

  it.effect(
    'shares a summary for 10 s; finished runs and a failed PR lookup are read again a minute later',
    () =>
      Effect.gen(function* () {
        const { files, github, layer } = yield* setup

        yield* seed(files)

        yield* Effect.gen(function* () {
          yield* Effect.flatMap(Ci, ci => ci.summary)
          yield* TestClock.adjust('5 seconds')
          yield* Effect.flatMap(Ci, ci => ci.summary)

          expect(yield* github.restCalls).toHaveLength(3)

          yield* TestClock.adjust('10 seconds')
          yield* Effect.flatMap(Ci, ci => ci.summary)

          expect(yield* github.restCalls).toHaveLength(3)

          yield* TestClock.adjust('1 minute')
          // The minter polled meanwhile.
          yield* files.setMinter(
            minter({
              admitted: '[{"repo":"magoz/o-o","id":1}]',
              skipped: '[{"repo":"magoz/o-o","id":3}]',
              polledAt: now + 70_000
            })
          )
          yield* Effect.flatMap(Ci, ci => ci.summary)

          expect((yield* github.restCalls).slice(3)).toEqual([
            runPath('magoz/o-o', 2),
            finishedListPath('magoz/o-o'),
            finishedListPath('magoz/geoplan-neo')
          ])
        }).pipe(Effect.provide(layer))
      })
  )

  it.effect('asks GitHub for the lists and the admitted runs once the minter stops polling', () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)
      yield* files.setMinter(
        minter({ admitted: '[{"repo":"magoz/o-o","id":1}]', polledAt: now - 2 * minute })
      )
      yield* github.setRest(runListPath('magoz/o-o', 'in_progress'), runs([gateRun]))
      yield* github.setRest(
        jobListPath('magoz/o-o', 1, 1),
        jobs(gateJobs.map(entry => ({ ...entry, status: 'completed', conclusion: 'success' })))
      )

      const ci = Option.getOrThrow(yield* summary(layer))
      const calls = yield* github.restCalls

      expect(ci.running[0]?.jobs.map(entry => entry.state)).toEqual([
        'success',
        'success',
        'success'
      ])
      expect(calls).toContain(runListPath('magoz/geoplan-neo', 'queued'))
      expect(calls).toContain(jobListPath('magoz/o-o', 1, 1))
      // A waiting run's kept jobs only place it in the queue.
      expect(calls).not.toContain(jobListPath('magoz/o-o', 2, 1))
      expect(calls).not.toContain(jobListPath('magoz/geoplan-neo', 5, 1))
    })
  )

  it.effect('marks the latest finished box run failed, with its job and cause, read once', () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)

      const failed = run(9, {
        status: 'completed',
        conclusion: 'failure',
        display_title: 'Agents list',
        updated_at: iso(now - 3 * minute)
      })

      yield* finishedFor(github, 'magoz/o-o', [
        run(8, { status: 'completed', conclusion: 'success', updated_at: iso(now - 9 * minute) }),
        failed,
        // On GitHub's runners: not the box's.
        run(10, { status: 'completed', conclusion: 'success', updated_at: iso(now - minute) })
      ])
      yield* files.setAnswer(jobListPath('magoz/o-o', 8, 1), jobs([job(81, 'static')]))
      yield* files.setAnswer(jobListPath('magoz/o-o', 9, 1), jobs([job(91, 'static')]))
      yield* files.setAnswer(
        jobListPath('magoz/o-o', 10, 1),
        jobs([job(101, 'static', { labels: ['ubuntu-latest'] })])
      )
      yield* github.setRest(
        jobListPath('magoz/o-o', 9, 1),
        jobs([
          job(91, 'static', { status: 'completed', conclusion: 'success' }),
          job(92, 'e2e (chromium)', {
            status: 'completed',
            conclusion: 'failure',
            steps: [
              { name: 'Set up job', conclusion: 'success' },
              { name: 'Run e2e', conclusion: 'failure' }
            ]
          })
        ])
      )
      yield* github.setRest(
        annotationsPath('magoz/o-o', 92),
        JSON.stringify([
          {
            path: '.github',
            start_line: 1,
            annotation_level: 'failure',
            message: 'Process completed with exit code 1.',
            title: null
          },
          {
            path: 'e2e/runner.test.ts',
            start_line: 42,
            annotation_level: 'failure',
            message: 'expected 5054 to be less than 5000\n  at …',
            title: 'stops waiting when a navigation ends'
          }
        ])
      )

      yield* Effect.gen(function* () {
        const ci = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(ci.failed).toBe(true)
        expect(ci.latestFailure).toEqual({
          repo: 'magoz/o-o',
          id: 9,
          url: 'https://github.com/magoz/o-o/actions/runs/9',
          event: 'pull_request',
          branch: 'feat/9',
          pr: undefined,
          title: 'Agents list',
          at: now - 3 * minute,
          job: 'e2e (chromium)',
          step: 'Run e2e',
          test: 'e2e/runner.test.ts:42 › stops waiting when a navigation ends',
          message: 'expected 5054 to be less than 5000'
        })

        // A newer pass clears the mark; the failure stays the latest failure, not read again.
        yield* finishedFor(github, 'magoz/o-o', [
          run(11, { status: 'completed', conclusion: 'success', updated_at: iso(now) }),
          failed
        ])
        yield* files.setAnswer(jobListPath('magoz/o-o', 11, 1), jobs([job(111, 'static')]))
        yield* TestClock.adjust('2 minutes')

        const later = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))
        const calls = yield* github.restCalls

        expect(later.failed).toBe(false)
        expect(later.latestFailure?.id).toBe(9)
        expect(calls.filter(path => path === jobListPath('magoz/o-o', 9, 1))).toHaveLength(1)
        expect(calls.filter(path => path === annotationsPath('magoz/o-o', 92))).toHaveLength(1)
      }).pipe(Effect.provide(layer))
    })
  )

  it.effect('reads a run the minter has not read yet from GitHub, again only after a minute', () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)
      // Every slot busy: the minter stopped polling, and a run came after its last look.
      yield* files.setMinter(
        minter({ admitted: '[{"repo":"magoz/o-o","id":1}]', polledAt: now - 3 * minute })
      )

      const late = run(7, { run_started_at: iso(now - minute), display_title: 'Late' })

      yield* github.setRest(runListPath('magoz/o-o', 'queued'), runs([waitingRun, late]))
      yield* github.setRest(jobListPath('magoz/o-o', 7, 1), jobs([job(71, 'static')]))

      yield* Effect.gen(function* () {
        const ci = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(ci.waiting.map(entry => entry.id)).toEqual([5, 2, 7])

        yield* TestClock.adjust('15 seconds')
        yield* Effect.flatMap(Ci, service => service.summary)
        yield* TestClock.adjust('1 minute')
        yield* Effect.flatMap(Ci, service => service.summary)

        const reads = (yield* github.restCalls).filter(
          path => path === jobListPath('magoz/o-o', 7, 1)
        )

        expect(reads).toHaveLength(2)
      }).pipe(Effect.provide(layer))
    })
  )

  it.effect('asks GitHub nothing while the minter backs off after a rate limit', () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)
      yield* files.setMinter(
        minter({
          admitted: '[{"repo":"magoz/o-o","id":1}]',
          skipped: '[{"repo":"magoz/o-o","id":3}]',
          backoffUntil: now + 5 * minute
        })
      )

      const ci = Option.getOrThrow(yield* summary(layer))

      // From the minter's answers alone.
      expect(ci.running.map(entry => entry.id)).toEqual([1])
      expect(yield* github.restCalls).toEqual([])
    })
  )

  it.effect('tries a failed lookup again a minute later, not on every summary', () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)
      // Vltra's own backoff: GitHub refused (`GitHub.rest` fails at once while it lasts).
      yield* github.setRateLimited(now + 30_000)

      yield* Effect.gen(function* () {
        const first = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(first.waiting.find(entry => entry.id === 2)?.pr).toBeUndefined()

        yield* github.setRateLimited(undefined)
        yield* github.setRest(
          runPath('magoz/o-o', 2),
          JSON.stringify(run(2, { pull_requests: [{ number: 808 }] }))
        )
        yield* TestClock.adjust('15 seconds')
        yield* Effect.flatMap(Ci, service => service.summary)

        const prReads = () =>
          Effect.map(github.restCalls, calls =>
            calls.filter(path => path === runPath('magoz/o-o', 2))
          )

        expect(yield* prReads()).toHaveLength(1)

        yield* TestClock.adjust('1 minute')

        const later = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(yield* prReads()).toHaveLength(2)
        expect(later.waiting.find(entry => entry.id === 2)?.pr).toBe(808)
      }).pipe(Effect.provide(layer))
    })
  )

  it.effect("reads a failure's job again a minute after a failed read, not every summary", () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)

      const failed = run(9, {
        status: 'completed',
        conclusion: 'failure',
        updated_at: iso(now - 3 * minute)
      })

      yield* finishedFor(github, 'magoz/o-o', [failed])
      yield* files.setAnswer(jobListPath('magoz/o-o', 9, 1), jobs([job(91, 'static')]))

      const jobReads = Effect.map(github.restCalls, calls =>
        calls.filter(path => path === jobListPath('magoz/o-o', 9, 1))
      )

      yield* Effect.gen(function* () {
        const first = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(first.latestFailure?.job).toBeUndefined()

        yield* github.setRest(
          jobListPath('magoz/o-o', 9, 1),
          jobs([job(91, 'static', { status: 'completed', conclusion: 'failure' })])
        )
        yield* github.setRest(annotationsPath('magoz/o-o', 91), '[]')
        yield* TestClock.adjust('15 seconds')
        yield* Effect.flatMap(Ci, service => service.summary)

        expect(yield* jobReads).toHaveLength(1)

        yield* TestClock.adjust('1 minute')

        const later = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(yield* jobReads).toHaveLength(2)
        expect(later.latestFailure?.job).toBe('static')
      }).pipe(Effect.provide(layer))
    })
  )

  it.effect("keeps a failure's job when its annotations fail; a retry asks for those only", () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)
      yield* finishedFor(github, 'magoz/o-o', [
        run(9, { status: 'completed', conclusion: 'failure', updated_at: iso(now - 3 * minute) })
      ])
      yield* files.setAnswer(jobListPath('magoz/o-o', 9, 1), jobs([job(91, 'static')]))
      yield* github.setRest(
        jobListPath('magoz/o-o', 9, 1),
        jobs([
          job(92, 'e2e', {
            status: 'completed',
            conclusion: 'failure',
            steps: [{ name: 'Run e2e', conclusion: 'failure' }]
          })
        ])
      )

      const reads = (path: string) =>
        Effect.map(github.restCalls, calls => calls.filter(call => call === path).length)

      yield* Effect.gen(function* () {
        const first = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(first.latestFailure).toMatchObject({ job: 'e2e', step: 'Run e2e' })
        expect(first.latestFailure?.test).toBeUndefined()

        yield* github.setRest(
          annotationsPath('magoz/o-o', 92),
          JSON.stringify([
            {
              path: 'e2e/a.test.ts',
              start_line: 3,
              annotation_level: 'failure',
              message: 'boom',
              title: null
            }
          ])
        )
        yield* TestClock.adjust('15 seconds')

        const meanwhile = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(meanwhile.latestFailure?.job).toBe('e2e')
        expect(yield* reads(annotationsPath('magoz/o-o', 92))).toBe(1)

        yield* TestClock.adjust('1 minute')

        const later = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(later.latestFailure).toMatchObject({
          job: 'e2e',
          step: 'Run e2e',
          test: 'e2e/a.test.ts:3',
          message: 'boom'
        })
        expect(yield* reads(jobListPath('magoz/o-o', 9, 1))).toBe(1)
        expect(yield* reads(annotationsPath('magoz/o-o', 92))).toBe(2)
      }).pipe(Effect.provide(layer))
    })
  )

  it.effect("asks GitHub with the minter's ETag for a path it kept", () =>
    Effect.gen(function* () {
      const { files, github, layer } = yield* setup

      yield* seed(files)
      yield* files.setMinter(
        minter({ admitted: '[{"repo":"magoz/o-o","id":1}]', polledAt: now - 3 * minute })
      )
      yield* files.setAnswer(runListPath('magoz/o-o', 'pending'), runs([]), 'W/"kept"')

      yield* summary(layer)

      const calls = yield* github.restCalls
      const seeds = yield* github.restSeeds

      expect(seeds[calls.indexOf(runListPath('magoz/o-o', 'pending'))]).toBe('W/"kept"')
      expect(seeds[calls.indexOf(runListPath('magoz/o-o', 'queued'))]).toBeUndefined()
    })
  )

  it.effect('shows a gate whose tm.sh is gone as stopped, and no queue without its folder', () =>
    Effect.gen(function* () {
      const { files, layer } = yield* setup

      yield* seed(files)
      yield* files.setCommand(4242, 'vim notes.md')

      yield* Effect.gen(function* () {
        const ci = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(ci.mergeQueue?.entries[0]?.outcome).toBe('stopped')

        yield* files.setGateStatuses(undefined)
        yield* TestClock.adjust('11 seconds')

        const later = Option.getOrThrow(yield* Effect.flatMap(Ci, service => service.summary))

        expect(later.mergeQueue).toBeUndefined()
        // No title from the gate: GitHub's own.
        expect(later.running[0]?.title).toBe('verify')
      }).pipe(Effect.provide(layer))
    })
  )
})
