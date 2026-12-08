import { Schema } from 'effect'

// The part of `merge-queue`'s `GET /api/status` Vltra reads (magoz/merge-queue `src/api/status.ts`,
// `src/api/box.ts` and `src/api/queue.ts` at a69cc03), copied: a field Vltra does not read is left out (a decode keeps
// what it knows); `merge-queue`'s status test decodes its answer with Vltra's schemas, so a change
// that would break this reading fails there first.

/** The view's stages: waiting for the gate, gating, merged, the deploy run watched, its smoke. */
export const ViewStage = Schema.Literals(['waiting', 'gate', 'merged', 'deploy', 'smoke'])

export type ViewStage = typeof ViewStage.Type

/** The view's outcomes: still going, passed (merged, deployed), failed at its stage, or stopped. */
export const ViewOutcome = Schema.Literals(['active', 'passed', 'failed', 'stopped'])

export type ViewOutcome = typeof ViewOutcome.Type

/** Where an entry is in its queue. */
export const EntryStateName = Schema.Literals(['waiting', 'running', 'ended', 'cancelled'])

export type EntryStateName = typeof EntryStateName.Type

/** The gate's own stage. */
export const GateStage = Schema.Literals([
  'queued',
  'preparing',
  'gate',
  'checks',
  'landing',
  'merged',
  'deploy',
  'done'
])

export type GateStage = typeof GateStage.Type

/** Why a request was not gated. */
export const RefusalReason = Schema.Literals([
  'BAD_REQUEST',
  'NOT_OPEN',
  'WRONG_BASE',
  'HEAD_MOVED',
  'TIP_MOVED',
  'MERGE_CONFLICT',
  'CI_DEFINITION_CHANGED',
  'NOT_GATE_ONLY',
  'CONFIG_INVALID'
])

export type RefusalReason = typeof RefusalReason.Type

/** How a gate ended (a merge's verification and a dry run's facts left out). */
export const GateOutcome = Schema.TaggedUnion({
  Merged: { sha: Schema.String, gateRun: Schema.Int },
  DryPassed: {},
  Refused: { reason: RefusalReason, detail: Schema.String },
  Failed: { stage: GateStage, detail: Schema.String }
})

export type GateOutcome = typeof GateOutcome.Type

/** How a merged entry's deploy went. */
export const DeployOutcome = Schema.Struct({
  run: Schema.NullOr(Schema.Int),
  conclusion: Schema.String,
  smoke: Schema.String,
  detail: Schema.String
})

export type DeployOutcome = typeof DeployOutcome.Type

/** A merged entry's deploy watch: watching `main`'s push run, or watched, with how it went. */
export const DeployWatch = Schema.TaggedUnion({
  Watching: { since: Schema.Number, run: Schema.NullOr(Schema.Int) },
  Watched: { endedAt: Schema.Number, outcome: DeployOutcome }
})

export type DeployWatch = typeof DeployWatch.Type

/** The fields `merge-queue`'s entries and tm.sh's share. */
const viewFields = {
  pr: Schema.Int,
  title: Schema.optionalKey(Schema.String),
  stage: ViewStage,
  outcome: ViewOutcome,
  /** What failed, or what the gate last said. */
  detail: Schema.optionalKey(Schema.String),
  /** When the entry was queued, epoch ms. */
  startedAt: Schema.Number,
  /** When its stage began, epoch ms. */
  stageAt: Schema.Number,
  updatedAt: Schema.Number,
  dry: Schema.Boolean,
  gateRun: Schema.optionalKey(Schema.Int),
  deployRun: Schema.optionalKey(Schema.Int),
  repo: Schema.String
}

/** One of `merge-queue`'s own entries. */
export const QueueEntry = Schema.Struct({
  ...viewFields,
  id: Schema.String,
  source: Schema.Literal('merge-queue'),
  /** Its place among the waiting entries (1 is next), while it waits. */
  position: Schema.optionalKey(Schema.Int),
  state: EntryStateName,
  gateStage: GateStage,
  result: Schema.optionalKey(GateOutcome),
  deploy: Schema.optionalKey(DeployWatch)
})

export type QueueEntry = typeof QueueEntry.Type

/** A pull request tm.sh is gating or gated, until tm.sh is retired. */
export const TmEntry = Schema.Struct({ ...viewFields, source: Schema.Literal('tm.sh') })

export type TmEntry = typeof TmEntry.Type

export type StatusEntry = QueueEntry | TmEntry

/**
 * A repository's queue: the entry gating, those waiting in order, the merged ones whose deploy is
 * watched, then those that ended in the last hour, newest first.
 */
export const StatusQueue = Schema.Struct({
  repo: Schema.String,
  entries: Schema.Array(Schema.Union([QueueEntry, TmEntry]))
})

export type StatusQueue = typeof StatusQueue.Type

/** A job of a run on the box. */
export const BoxJob = Schema.Struct({
  name: Schema.String,
  state: Schema.Literals(['queued', 'running', 'success', 'failure', 'cancelled', 'skipped'])
})

export type BoxJob = typeof BoxJob.Type

/** What started a run. */
export const BoxEvent = Schema.Literals(['pull_request', 'push', 'gate', 'dispatch', 'other'])

export type BoxEvent = typeof BoxEvent.Type

/** The latest box run that failed. */
export const BoxFailure = Schema.Struct({
  repo: Schema.String,
  id: Schema.Number,
  url: Schema.String,
  event: BoxEvent,
  branch: Schema.String,
  pr: Schema.optionalKey(Schema.Number),
  title: Schema.String,
  /** When it ended, epoch ms. */
  at: Schema.Number,
  job: Schema.optionalKey(Schema.String),
  step: Schema.optionalKey(Schema.String),
  test: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String)
})

export type BoxFailure = typeof BoxFailure.Type

/** Used out of a cap. */
export const BoxCount = Schema.Struct({ used: Schema.Number, cap: Schema.Number })

/**
 * The box now (`box`): its slots and runners in use of their caps, the latest box run that failed.
 * Its `running` and `waiting` runs are `queue`'s now, not read here.
 */
export const BoxSummary = Schema.Struct({
  latestFailure: Schema.optionalKey(BoxFailure),
  box: Schema.Struct({ slots: BoxCount, full: BoxCount, light: BoxCount })
})

export type BoxSummary = typeof BoxSummary.Type

/** The minter's lane: full runs and light ones, each admitted up to its own cap. */
export const Lane = Schema.Literals(['full', 'light'])

/**
 * A run in the box's queue: holding the box (`admitted`), waiting in the minter's order
 * (`waiting`), a gate run the minter has not listed yet (`unseen`, placed among the waiting), or
 * one whose jobs took no runner (`skipped`).
 */
export const QueueRun = Schema.Struct({
  kind: Schema.Literal('run'),
  /** Its place in the queue, from 1, across both lanes. */
  position: Schema.Int,
  state: Schema.Literals(['admitted', 'waiting', 'skipped', 'unseen']),
  repo: Schema.String,
  id: Schema.Number,
  url: Schema.String,
  lane: Lane,
  event: BoxEvent,
  branch: Schema.String,
  /** Its pull request: a pull request's run, or the merge gate's (`gate/pr-<N>`). */
  pr: Schema.optionalKey(Schema.Number),
  /** The pull request's title (the gate's), else GitHub's for the run; absent until read. */
  title: Schema.optionalKey(Schema.String),
  /** When it started on GitHub, epoch ms. */
  startedAt: Schema.optionalKey(Schema.Number),
  /** When its first job on the box started, epoch ms; absent while none has. */
  runningSince: Schema.optionalKey(Schema.Number),
  /** Its jobs on the box, once read (none while it waits). */
  jobs: Schema.Array(BoxJob),
  /** The `merge-queue` entry whose gate run it is. */
  entry: Schema.optionalKey(Schema.String)
})

export type QueueRun = typeof QueueRun.Type

/**
 * A merge with no run yet, placed where its gate run will go: waiting for the gate before it in its
 * repository (`waits for #848's gate in magoz/o-o`, `waits for #849 (landing) in magoz/o-o`,
 * `next in magoz/o-o's merge queue`), or preparing its own (`preparing its gate`).
 */
export const QueueMerge = Schema.Struct({
  kind: Schema.Literal('merge'),
  position: Schema.Int,
  state: Schema.Literals(['waiting', 'preparing']),
  repo: Schema.String,
  pr: Schema.Number,
  title: Schema.optionalKey(Schema.String),
  /** The `merge-queue` entry. */
  entry: Schema.String,
  /** When it was queued, epoch ms. */
  queuedAt: Schema.Number,
  detail: Schema.String
})

export type QueueMerge = typeof QueueMerge.Type

export const QueueItem = Schema.Union([QueueRun, QueueMerge])

export type QueueItem = typeof QueueItem.Type

/**
 * The one box queue (`queue`; magoz/merge-queue `src/api/queue.ts` at a69cc03): the minter's order
 * as of its last poll, `merge-queue`'s merges with no run yet placed in it. Its priority classes
 * (`order`, an item's `class`) are not read: the list keeps the queue's order.
 */
export const BoxQueue = Schema.Struct({
  /** The minter's last poll, epoch ms: the queue as of then. */
  asOf: Schema.optionalKey(Schema.Number),
  /** Admitted, then waiting (unseen runs and merges among them), then skipped. */
  items: Schema.Array(QueueItem)
})

export type BoxQueue = typeof BoxQueue.Type

export const Status = Schema.Struct({
  version: Schema.String,
  /** When it was read, epoch ms. */
  updatedAt: Schema.Number,
  /** Each repository's merges: the one gating, those waiting, those that ended in the last hour. */
  queues: Schema.Array(StatusQueue),
  /** Absent where no minter runs. */
  box: Schema.optionalKey(BoxSummary),
  /** Absent where no minter runs. */
  queue: Schema.optionalKey(BoxQueue)
})

export type Status = typeof Status.Type
