import { readFile } from 'node:fs/promises'
import { Effect, Layer, Predicate, Schema } from 'effect'
import { emptySeries, HistoryPoint } from '@/lib/data/vltra/host-history'
import type { HistorySeries, MinutePoint } from '@/lib/data/vltra/host-history'
import { HostHistoryFile, HostHistoryStoreError } from '@/lib/services/host-history/service'
import { stateFilePath, writeStateFileSync } from '@/lib/services/state-files'

// The host history file: read once when the sampler starts, rewritten whole by it (at most once a
// minute, and on shutdown). Missing or unreadable means an empty history; the next save replaces
// it. Saving blocks (a few ms, once a minute): the shutdown's save runs in the signal handler,
// which must finish before Next's own handler exits the process. Compact JSON, a minute a row
// (`[at, cores, memory, stall, overloaded, command, its cores]`): a full day stays ~150 KB.

/**
 * `VLTRA_HOST_HISTORY_FILE`, else `$XDG_STATE_HOME/vltra/host-history.json`
 * (`host-history.dev.json` under `next dev`).
 */
export const hostHistoryFilePath = stateFilePath('VLTRA_HOST_HISTORY_FILE', 'host-history')

const Overloaded = Schema.Literals([0, 1])

/** A minute with no command in use, or with its top command and cores. */
const MinuteRow = Schema.Union([
  Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number, Overloaded]),
  Schema.Tuple([
    Schema.Number,
    Schema.Number,
    Schema.Number,
    Schema.Number,
    Overloaded,
    Schema.String,
    Schema.Number
  ])
])

type MinuteRow = typeof MinuteRow.Type

/** Files from before the day (`points` only) load with no minutes. */
const HistoryFile = Schema.Struct({
  points: Schema.Array(HistoryPoint),
  minutes: Schema.optional(Schema.Array(MinuteRow))
})

const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(HistoryFile))

export const minuteRow = ({ at, cores, memory, stall, overloaded, top }: MinutePoint): MinuteRow =>
  top === undefined
    ? [at, cores, memory, stall, overloaded ? 1 : 0]
    : [at, cores, memory, stall, overloaded ? 1 : 0, top.command, top.cores]

export const minuteOfRow = (row: MinuteRow): MinutePoint => {
  const [at, cores, memory, stall, overloaded] = row
  const point = { at, cores, memory, stall, overloaded: overloaded === 1 }

  return row.length === 7 ? { ...point, top: { command: row[5], cores: row[6] } } : point
}

const messageOf = (cause: unknown) =>
  Predicate.isError(cause) ? cause.message : 'host history file failed'

const isMissing = (cause: unknown) =>
  Predicate.hasProperty(cause, 'code') && cause.code === 'ENOENT'

const startOver = (file: string, reason: string) =>
  Effect.logWarning('Host history file unusable; starting an empty history', file, reason).pipe(
    Effect.as(emptySeries)
  )

/** The host history file service over `file`. */
export const makeHostHistoryFile = (file: string) =>
  HostHistoryFile.of({
    load: Effect.tryPromise({ try: () => readFile(file, 'utf8'), catch: cause => cause }).pipe(
      Effect.matchEffect({
        onFailure: cause =>
          isMissing(cause) ? Effect.succeed(emptySeries) : startOver(file, messageOf(cause)),
        onSuccess: text =>
          decodeFile(text).pipe(
            Effect.map((contents): HistorySeries => ({
              points: contents.points,
              minutes: (contents.minutes ?? []).map(minuteOfRow)
            })),
            Effect.catch(error => startOver(file, error.message))
          )
      })
    ),
    save: series =>
      Effect.try({
        try: () =>
          writeStateFileSync(
            file,
            { points: series.points, minutes: series.minutes.map(minuteRow) },
            'compact'
          ),
        catch: cause => new HostHistoryStoreError({ message: messageOf(cause) })
      })
  })

export const HostHistoryFileLive = Layer.effect(
  HostHistoryFile,
  Effect.map(hostHistoryFilePath, makeHostHistoryFile).pipe(Effect.orDie)
)
