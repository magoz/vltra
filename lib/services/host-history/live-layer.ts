import { readFile } from 'node:fs/promises'
import { Effect, Layer, Predicate, Schema } from 'effect'
import { HistoryPoint } from '@/lib/data/vltra/host-history'
import { HostHistoryFile, HostHistoryStoreError } from '@/lib/services/host-history/service'
import { stateFilePath, writeStateFileSync } from '@/lib/services/state-files'

// The host history file: read once when the sampler starts, rewritten whole by it (at most once a
// minute, and on shutdown). Missing or unreadable means an empty hour; the next save replaces it.
// Saving blocks (a few ms, once a minute): the shutdown's save runs in the signal handler, which
// must finish before Next's own handler exits the process.

/**
 * `VLTRA_HOST_HISTORY_FILE`, else `$XDG_STATE_HOME/vltra/host-history.json`
 * (`host-history.dev.json` under `next dev`).
 */
export const hostHistoryFilePath = stateFilePath('VLTRA_HOST_HISTORY_FILE', 'host-history')

const HistoryFile = Schema.Struct({ points: Schema.Array(HistoryPoint) })

const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(HistoryFile))

const messageOf = (cause: unknown) =>
  Predicate.isError(cause) ? cause.message : 'host history file failed'

const isMissing = (cause: unknown) =>
  Predicate.hasProperty(cause, 'code') && cause.code === 'ENOENT'

const empty: ReadonlyArray<HistoryPoint> = []

const startOver = (file: string, reason: string) =>
  Effect.logWarning('Host history file unusable; starting an empty hour', file, reason).pipe(
    Effect.as(empty)
  )

/** The host history file service over `file`. */
export const makeHostHistoryFile = (file: string) =>
  HostHistoryFile.of({
    load: Effect.tryPromise({ try: () => readFile(file, 'utf8'), catch: cause => cause }).pipe(
      Effect.matchEffect({
        onFailure: cause =>
          isMissing(cause) ? Effect.succeed(empty) : startOver(file, messageOf(cause)),
        onSuccess: text =>
          decodeFile(text).pipe(
            Effect.map(contents => contents.points),
            Effect.catch(error => startOver(file, error.message))
          )
      })
    ),
    save: points =>
      Effect.try({
        try: () => writeStateFileSync(file, { points }),
        catch: cause => new HostHistoryStoreError({ message: messageOf(cause) })
      })
  })

export const HostHistoryFileLive = Layer.effect(
  HostHistoryFile,
  Effect.map(hostHistoryFilePath, makeHostHistoryFile).pipe(Effect.orDie)
)
