import { Context, Schema } from 'effect'
import type { Effect } from 'effect'
import type { HistorySeries } from '@/lib/data/vltra/host-history'

/** The host history file could not be written (the history stays in memory meanwhile). */
export class HostHistoryStoreError extends Schema.TaggedError<HostHistoryStoreError>()(
  'HostHistoryStoreError',
  { message: Schema.String }
) {}

export type HostHistoryFileOperations = {
  /**
   * The series saved last, as saved; empty when the file is missing or unreadable, no minutes
   * from a file older than them.
   */
  readonly load: Effect.Effect<HistorySeries>
  /** Replaces the file with `series`, synchronously (the live file): a signal handler runs it. */
  readonly save: (series: HistorySeries) => Effect.Effect<void, HostHistoryStoreError>
}

/**
 * The host sampler's last hour and day on disk, so a restart (every `pnpm ship`) keeps the panel's
 * graph. Vltra's own file, never session state; losing it costs only the history.
 */
export class HostHistoryFile extends Context.Service<HostHistoryFile, HostHistoryFileOperations>()(
  '@vltra/HostHistoryFile'
) {}
