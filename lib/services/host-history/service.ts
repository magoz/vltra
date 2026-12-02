import { Context, Schema } from 'effect'
import type { Effect } from 'effect'
import type { HistoryPoint } from '@/lib/data/vltra/host-history'

/** The host history file could not be written (the hour stays in memory meanwhile). */
export class HostHistoryStoreError extends Schema.TaggedError<HostHistoryStoreError>()(
  'HostHistoryStoreError',
  { message: Schema.String }
) {}

export type HostHistoryFileOperations = {
  /** The points saved last, as saved; none when the file is missing or unreadable. */
  readonly load: Effect.Effect<ReadonlyArray<HistoryPoint>>
  /** Replaces the file with `points`, synchronously (the live file): a signal handler runs it. */
  readonly save: (points: ReadonlyArray<HistoryPoint>) => Effect.Effect<void, HostHistoryStoreError>
}

/**
 * The host sampler's last hour on disk, so a restart (every `pnpm ship`) keeps the panel's graph.
 * Vltra's own file, never session state; losing it costs only the hour.
 */
export class HostHistoryFile extends Context.Service<HostHistoryFile, HostHistoryFileOperations>()(
  '@vltra/HostHistoryFile'
) {}
