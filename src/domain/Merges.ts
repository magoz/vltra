import { Schema } from 'effect'

// `GET /api/vltra/merges`: the box's test runs and merges as one list (DESIGN.md "Merges"), what the
// header's reading and its popover draw. Vltra's server builds it from `merge-queue`'s
// `GET /api/status` (`src/lib/data/vltra/merges.ts`): every pull request or run once, one state.

/**
 * A job of a run on the box, as GitHub reports it; `other`: a state `merge-queue` sent that Vltra
 * does not know (shown as finished).
 */
export const MergesJobState = Schema.Literals([
  'queued',
  'running',
  'success',
  'failure',
  'cancelled',
  'skipped',
  'other'
])

export type MergesJobState = typeof MergesJobState.Type

export const MergesJob = Schema.Struct({ name: Schema.String, state: MergesJobState })

export type MergesJob = typeof MergesJob.Type

/**
 * What an item is: a merge (`merge-queue`'s or tm.sh's, with its gate run), a pull request's own
 * run, a push to `main`, or another run (a dispatch).
 */
export const MergesKind = Schema.Literals(['merge', 'pr', 'main', 'other'])

export type MergesKind = typeof MergesKind.Type

/**
 * Its one state: running its tests on the box, waiting for a slot (GitHub started it, the box has
 * not admitted it), stuck (a gate run the box has not picked up ten minutes after its dispatch
 * while a slot was free: cancel the merge, queue it again), next to merge (queued, not started),
 * starting (its merge prepared, its run dispatched), checking (the gate's checks), waiting for the
 * base's other required checks (`requiredChecks`), landing, deploying, smoke-testing, deployed (or
 * merged, when its deploy is not watched), failed. A cancelled merge or a dry run is not listed.
 */
export const MergesState = Schema.Literals([
  'testing',
  'waiting-slot',
  'stuck',
  'next-to-merge',
  'starting',
  'checking',
  'waiting-required',
  'landing',
  'deploying',
  'smoke-testing',
  'deployed',
  'merged',
  'failed'
])

export type MergesState = typeof MergesState.Type

/** The run on the box behind an item: its queue and its jobs. */
export const MergesRun = Schema.Struct({
  id: Schema.Number,
  /** The minter's lane: `full` or `light` (or another, as it names it). */
  class: Schema.String,
  /** Admitted: its jobs may take slots. */
  admitted: Schema.Boolean,
  jobs: Schema.Array(MergesJob),
  /** GitHub's word on it (`queued`, `in_progress`, `completed`…), once read. */
  status: Schema.optional(Schema.String),
  /** Its workflow's name (`verify`, `dev-smoke`), once read. */
  workflow: Schema.optional(Schema.String),
  /**
   * Every job its workflow file declares, in the file's order (`unit (…)`: a matrix, its jobs
   * `unit (1/3)`…), once read: what it will run before GitHub lists its jobs.
   */
  stages: Schema.optional(Schema.Array(Schema.String))
})

export type MergesRun = typeof MergesRun.Type

/** One event of a merge's history: when, and what happened. */
export const MergesEvent = Schema.Struct({ at: Schema.Number, what: Schema.String })

export type MergesEvent = typeof MergesEvent.Type

export const MergesItem = Schema.Struct({
  /** Unique in the list (`magoz/o-o#850`, `magoz/o-o@48160447163`). */
  key: Schema.String,
  /** `owner/name`. */
  repo: Schema.String,
  kind: MergesKind,
  pr: Schema.optional(Schema.Number),
  /**
   * As GitHub or the merge has it (a conventional-commit prefix stripped when shown); absent until
   * read.
   */
  title: Schema.optional(Schema.String),
  /** Its pull request or its run on GitHub. */
  url: Schema.optional(Schema.String),
  state: MergesState,
  /** When its state began (its run's first job, its stage, its merge), epoch ms: its age. */
  since: Schema.Number,
  run: Schema.optional(MergesRun),
  /** A merge waiting its turn: the pull request it comes after. */
  after: Schema.optional(Schema.Number),
  /** A push to `main`: the pull request whose merge it tests. */
  mergeOf: Schema.optional(Schema.Number),
  /** A failure: where (`prepare`, `gate`…) and in a few words (`merge conflict`). */
  failedAt: Schema.optional(Schema.String),
  failure: Schema.optional(Schema.String),
  /** One line of cause or advice under a failure. */
  cause: Schema.optional(Schema.String),
  /** A merge with no run yet: what its gate run will run (its gate workflow's jobs), once read. */
  stages: Schema.optional(Schema.Array(Schema.String)),
  /** A merge's history, oldest first (`queued (normal) again after failed at gate: …`), capped. */
  history: Schema.optional(Schema.Array(MergesEvent)),
  /**
   * The checks the base's rules require beyond the gate's own, each with its state on the head
   * (`success`, `pending`, `failure`, `missing`, or another): what `waiting-required` waits for.
   */
  requiredChecks: Schema.optional(
    Schema.Array(Schema.Struct({ name: Schema.String, state: Schema.String }))
  )
})

export type MergesItem = typeof MergesItem.Type

/** Used out of a cap. */
export const MergesCount = Schema.Struct({ used: Schema.Number, cap: Schema.Number })

export type MergesCount = typeof MergesCount.Type

export const MergesStatus = Schema.Struct({
  /** When `merge-queue` answered, epoch ms. */
  at: Schema.Number,
  /** When the minter last looked at GitHub (what the runs say), epoch ms. */
  polledAt: Schema.optional(Schema.Number),
  /**
   * The minter: `polling`, `busy` (every slot busy, no poll runs), `no-slots` (every slot the
   * listener's), `stopped`, or another.
   */
  minter: Schema.optional(Schema.String),
  /**
   * The box's scale-set listener, where one runs: `running`, `stopped` (its runs no longer shown,
   * their gates stall), or another; `at`, its queue's last write, epoch ms.
   */
  listener: Schema.optional(
    Schema.Struct({
      state: Schema.String,
      at: Schema.Number,
      /** While it runs, the repositories it left out (their scale sets cannot be made) and why. */
      skipped: Schema.optional(
        Schema.Array(Schema.Struct({ repo: Schema.String, why: Schema.String }))
      )
    })
  ),
  /** Items `merge-queue` sent that Vltra could not read, left out of the list. */
  unreadable: Schema.optional(Schema.Number),
  /** Absent where no minter runs (no slots or runners to show). */
  slots: Schema.optional(MergesCount),
  history: Schema.optional(
    Schema.Struct({
      jobs: Schema.Int,
      meanWaitSeconds: Schema.Int,
      hostedMinutes: Schema.Int,
      apiCachePercent: Schema.optionalKey(Schema.Int)
    })
  ),
  /** The minter's full and light runs of their caps; RUNNERS's without `budgets`. */
  full: Schema.optional(MergesCount),
  light: Schema.optional(MergesCount),
  /**
   * The listener's classes against their budgets, while it runs: heavy (gate and normal runs) and
   * its gate reserve (normal runs at most heavy's budget less it), light, tail. RUNNERS's when read.
   */
  budgets: Schema.optional(
    Schema.Struct({
      heavy: MergesCount,
      reserve: Schema.Number,
      light: MergesCount,
      tail: MergesCount
    })
  ),
  /** Every pull request and run once, in the queues' and the admission's order. */
  items: Schema.Array(MergesItem)
})

export type MergesStatus = typeof MergesStatus.Type

/**
 * `GET /api/vltra/merges`'s `503`: `merge-queue` did not answer Vltra's server (`error` says how).
 * A failure without it is Vltra's own (its server unreachable), not `merge-queue`'s.
 */
export const MergesUnavailable = Schema.Struct({
  unavailable: Schema.Literal('merge-queue'),
  error: Schema.String
})

export type MergesUnavailable = typeof MergesUnavailable.Type

/** The merges read reached Vltra's server, and `merge-queue` did not answer it. */
export class MergeQueueUnreachable extends Schema.TaggedError<MergeQueueUnreachable>()(
  'MergeQueueUnreachable',
  { reason: Schema.String }
) {}
