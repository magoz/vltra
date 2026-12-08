import { Schema } from 'effect'
import { HostSpace } from './Vltra.ts'

// `GET /api/vltra/ci`: the box's self-hosted CI as the header's indicator and its popover read it
// (DESIGN.md "CI"): the minter's admitted and waiting runs with their jobs, the latest failure,
// the machine's slots and pressure, and o-o's merge queue (`tm.sh`'s status files).

/** A job as its chip shows it. */
export const CiJobState = Schema.Literals([
  'queued',
  'running',
  'success',
  'failure',
  'cancelled',
  'skipped'
])

export type CiJobState = typeof CiJobState.Type

/** One job of a run that runs on the box (its `runs-on` names `box` or `box-light`). */
export const CiJob = Schema.Struct({ name: Schema.String, state: CiJobState })

export type CiJob = typeof CiJob.Type

/**
 * What started a run: a pull request's push, a push (to `main`), the merge gate's dispatch on
 * `gate/pr-<N>`, another dispatch, or anything else (a schedule).
 */
export const CiEvent = Schema.Literals(['pull_request', 'push', 'gate', 'dispatch', 'other'])

export type CiEvent = typeof CiEvent.Type

/** The minter's two queues: full runs (`box`) and light ones (`box-light`). */
export const CiClass = Schema.Literals(['full', 'light'])

export type CiClass = typeof CiClass.Type

/** A run of one of the minter's repositories, admitted or waiting. */
export const CiRun = Schema.Struct({
  /** `owner/name`. */
  repo: Schema.String,
  id: Schema.Number,
  /** The run on GitHub. */
  url: Schema.String,
  event: CiEvent,
  /** The branch it runs on (`gate/pr-820`, `main`, a pull request's head). */
  branch: Schema.String,
  /** Its pull request: a pull request's run, or the merge gate's (`gate/pr-<N>`); else absent. */
  pr: Schema.optional(Schema.Number),
  /** GitHub's title for it: the pull request's or the head commit's. */
  title: Schema.String,
  class: CiClass,
  /** When it started on GitHub, epoch ms: its place in the admission's queue. */
  startedAt: Schema.Number,
  /** When its first job on the box started, epoch ms; absent while none has. */
  runningSince: Schema.optional(Schema.Number),
  /** Its jobs on the box, in GitHub's order (none while it waits). */
  jobs: Schema.Array(CiJob)
})

export type CiRun = typeof CiRun.Type

/** The latest box run that failed: its failing job and, when GitHub annotated it, why. */
export const CiFailure = Schema.Struct({
  repo: Schema.String,
  id: Schema.Number,
  url: Schema.String,
  event: CiEvent,
  branch: Schema.String,
  pr: Schema.optional(Schema.Number),
  title: Schema.String,
  /** When it ended, epoch ms. */
  at: Schema.Number,
  /** The first failed job on the box, once read (`e2e (chromium)`). */
  job: Schema.optional(Schema.String),
  /** That job's failed step (`Run tests`). */
  step: Schema.optional(Schema.String),
  /** Where its first failure annotation points (`src/x.test.ts:42`, a test's title). */
  test: Schema.optional(Schema.String),
  /** The annotation's message, its first line (`expected 5054 to be less than 5000`). */
  message: Schema.optional(Schema.String)
})

export type CiFailure = typeof CiFailure.Type

/** Pressure stall information `some` (%): the share of time a task waited, over 10 s, 1 and 5 min. */
export const CiPressure = Schema.Struct({
  avg10: Schema.Number,
  avg60: Schema.Number,
  avg300: Schema.Number
})

export type CiPressure = typeof CiPressure.Type

/** Used out of a cap. */
export const CiCount = Schema.Struct({ used: Schema.Number, cap: Schema.Number })

export type CiCount = typeof CiCount.Type

/**
 * The machine as the minter sees it: slots running a job out of `CI_SLOTS`, the full and light
 * runs admitted out of their caps (`CI_FULL_RUNS`, held at one by the memory guard; `CI_FAST_RUNS`),
 * the machine's CPU and memory pressure and swap in use (each absent when unreadable).
 */
export const CiBox = Schema.Struct({
  slots: CiCount,
  full: CiCount,
  light: CiCount,
  cpu: Schema.optional(CiPressure),
  memory: Schema.optional(CiPressure),
  swap: Schema.optional(HostSpace)
})

export type CiBox = typeof CiBox.Type

/**
 * Where a pull request is in the merge gate (`tm.sh`): waiting for the gate (another holds its
 * lock), gated (local checks and the gate run), merged, its deploy run watched, its smoke check.
 */
export const GateStage = Schema.Literals(['waiting', 'gate', 'merged', 'deploy', 'smoke'])

export type GateStage = typeof GateStage.Type

/**
 * How it ended: still going (`active`), done (`passed`: merged, deployed, smoke green), `failed`
 * at its stage, or `stopped` (its `tm.sh` is gone without saying: killed, a reboot).
 */
export const GateOutcome = Schema.Literals(['active', 'passed', 'failed', 'stopped'])

export type GateOutcome = typeof GateOutcome.Type

/** One pull request in the merge gate, from its status file. */
export const GateEntry = Schema.Struct({
  pr: Schema.Number,
  /** The pull request's title, once the gate read it. */
  title: Schema.optional(Schema.String),
  stage: GateStage,
  outcome: GateOutcome,
  /** What failed (the gate's first `FAIL` line), or the last thing it said. */
  detail: Schema.optional(Schema.String),
  /** When `tm.sh` started for it, epoch ms. */
  startedAt: Schema.Number,
  /** When its stage began, epoch ms (the pill's time). */
  stageAt: Schema.Number,
  /** When `tm.sh` last wrote it, epoch ms. */
  updatedAt: Schema.Number,
  /** A `--dry` run: it gates, never merges. */
  dry: Schema.Boolean,
  /** The gate's own run of `verify.yml` (`gate/pr-<N>`), once dispatched. */
  gateRun: Schema.optional(Schema.Number),
  /** `main`'s push run after the merge (it deploys production), once found. */
  deployRun: Schema.optional(Schema.Number)
})

export type GateEntry = typeof GateEntry.Type

/**
 * o-o's merge queue: the pull requests still in the gate, in the order they came (the one gating
 * first), then those that ended in the last hour, newest first.
 */
export const MergeQueue = Schema.Struct({
  repo: Schema.String,
  entries: Schema.Array(GateEntry)
})

export type MergeQueue = typeof MergeQueue.Type

/** `GET /api/vltra/ci`: `503` off the box (no minter). */
export const CiSummary = Schema.Struct({
  /** When it was read, epoch ms. */
  at: Schema.Number,
  /** The minter's last look at GitHub, epoch ms (its answers are what this shows). */
  polledAt: Schema.optional(Schema.Number),
  /** The admitted runs, oldest first. */
  running: Schema.Array(CiRun),
  /** The runs waiting for admission, oldest first. */
  waiting: Schema.Array(CiRun),
  /** The latest finished box run failed (a cancelled one counts as neither). */
  failed: Schema.Boolean,
  latestFailure: Schema.optional(CiFailure),
  box: CiBox,
  /** Absent without the merge gate's status directory. */
  mergeQueue: Schema.optional(MergeQueue)
})

export type CiSummary = typeof CiSummary.Type
