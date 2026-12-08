import { Option, Schema } from 'effect'
import { GateStage } from '@/domain/Ci'
import type { GateEntry, MergeQueue } from '@/domain/Ci'

// The merge gate's status files: `tm.sh` (the o-o orchestrator's merge script) writes one per pull
// request, `<dir>/pr-<N>.json`, replaced atomically at each stage (schema `version` 1):
//
//   { "version": 1, "repo": "magoz/o-o", "pr": 820, "head": "<40-hex sha>", "title": "…",
//     "stage": "waiting" | "gate" | "merged" | "deploy" | "smoke",
//     "outcome": "running" | "passed" | "failed" | "stopped", "detail": "…",
//     "startedAt": <unix s>, "stageAt": <unix s>, "updatedAt": <unix s>, "pid": <tm.sh's pid>,
//     "dry": false,
//     "gateRun": <run id>, "prRun": <run id>, "deployRun": <run id> }
//
// `title`, `detail` and the run ids only once known; `stageAt` changes only with the stage (files
// from before it fall back to `updatedAt`). Vltra reads them (DESIGN.md "CI"), never writes them.

/** One status file as `tm.sh` writes it. */
export const GateStatusFile = Schema.Struct({
  version: Schema.Literal(1),
  repo: Schema.String,
  pr: Schema.Number,
  head: Schema.String,
  title: Schema.optional(Schema.String),
  stage: GateStage,
  outcome: Schema.Literals(['running', 'passed', 'failed', 'stopped']),
  detail: Schema.optional(Schema.String),
  startedAt: Schema.Number,
  stageAt: Schema.optional(Schema.Number),
  updatedAt: Schema.Number,
  pid: Schema.Number,
  dry: Schema.Boolean,
  gateRun: Schema.optional(Schema.Number),
  prRun: Schema.optional(Schema.Number),
  deployRun: Schema.optional(Schema.Number)
})

export type GateStatusFile = typeof GateStatusFile.Type

const decodeStatus = Schema.decodeUnknownOption(Schema.fromJsonString(GateStatusFile))

/** A status file's text; none when it is not one (half a file cannot be: they are renamed in). */
export const parseGateStatus = (text: string) => decodeStatus(text)

/** How long an ended pull request stays in the queue's view. */
export const gateKeepAfter = 60 * 60_000

/** The gate's place first, those waiting for it, then the merged ones still watched. */
const stageRank: Readonly<Record<GateEntry['stage'], number>> = {
  gate: 0,
  waiting: 1,
  merged: 2,
  deploy: 3,
  smoke: 4
}

/**
 * The merge queue from the status files: each pull request's latest (a second file for the same
 * PR cannot be, but the newest wins), still going while its `tm.sh` runs (`alive`, by pid; a
 * running one whose process is gone is `stopped`), ended ones for an hour. Going first, in the
 * gate's order: the one gating, those waiting by when they came, then merged ones still watched;
 * then ended ones, newest first. `repo` is the queue's (the files' when they say, o-o's else).
 */
export const mergeQueue = (
  files: ReadonlyArray<GateStatusFile>,
  alive: (pid: number) => boolean,
  now: number
): MergeQueue => {
  const latest = new Map<number, GateStatusFile>()

  for (const file of files) {
    const known = latest.get(file.pr)

    if (known === undefined || file.updatedAt >= known.updatedAt) latest.set(file.pr, file)
  }

  const entries = Array.from(latest.values()).flatMap((file): ReadonlyArray<GateEntry> => {
    const outcome =
      file.outcome === 'running' ? (alive(file.pid) ? 'active' : 'stopped') : file.outcome

    const updatedAt = file.updatedAt * 1000

    if (outcome !== 'active' && now - updatedAt > gateKeepAfter) return []

    return [
      {
        pr: file.pr,
        title: file.title,
        stage: file.stage,
        outcome,
        detail: file.detail,
        startedAt: file.startedAt * 1000,
        stageAt: (file.stageAt ?? file.updatedAt) * 1000,
        updatedAt,
        dry: file.dry,
        gateRun: file.gateRun,
        deployRun: file.deployRun
      }
    ]
  })

  const going = entries
    .filter(entry => entry.outcome === 'active')
    .toSorted(
      (left, right) =>
        stageRank[left.stage] - stageRank[right.stage] || left.startedAt - right.startedAt
    )

  const ended = entries
    .filter(entry => entry.outcome !== 'active')
    .toSorted((left, right) => right.updatedAt - left.updatedAt)

  return { repo: files[0]?.repo ?? 'magoz/o-o', entries: [...going, ...ended] }
}

/** The status files that parse, the rest skipped. */
export const gateStatuses = (texts: ReadonlyArray<string>) =>
  texts.flatMap(text => Option.toArray(parseGateStatus(text)))
