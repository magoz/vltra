import { Context, Schema } from 'effect'
import type { Effect } from 'effect'
import type { Status } from '@/lib/services/merge-queue/wire'

/** `merge-queue` is down, unreachable, or answered something Vltra cannot read. */
export class MergeQueueUnavailableError extends Schema.TaggedError<MergeQueueUnavailableError>()(
  'MergeQueueUnavailableError',
  { message: Schema.String }
) {}

export type MergeQueueOperations = {
  /** Its whole state: the merge queues and the box's runs (`GET /api/status`). */
  readonly status: Effect.Effect<Status, MergeQueueUnavailableError>
}

/**
 * The box's merge queues and test runs, read from `merge-queue` (magoz/merge-queue) on this
 * machine. Read-only.
 */
export class MergeQueue extends Context.Service<MergeQueue, MergeQueueOperations>()(
  '@vltra/MergeQueue'
) {}
