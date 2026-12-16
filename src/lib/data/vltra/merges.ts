import { Clock, Effect, Schema } from 'effect'
import { MergesJobState } from '@/domain/Merges'
import type { MergesItem, MergesRun, MergesStatus } from '@/domain/Merges'
import { MergeQueue } from '@/lib/services/merge-queue/service'
import { DeployWatch, GateOutcome } from '@/lib/services/merge-queue/wire'
import type {
  BoxFailure,
  GateStage,
  QueueEntry,
  QueueRun,
  RefusalReason,
  Status,
  StatusEntry,
  TmEntry,
  ViewStage
} from '@/lib/services/merge-queue/wire'

// The box's merges and test runs as one list (DESIGN.md "Merges"), from `merge-queue`'s
// `GET /api/status`: every pull request or run once, one state each. Pure but `loadMerges`.
//
// `queue` is the box's one queue in the minter's order (a gate run names its merge's entry, a merge
// with no run yet sits where its run will go); `queues` has every merge, past its gate run too
// (checking, landing, deploying, deployed, failed); `box` the slots and runners in use and the
// latest failure. `mergesOf` is the one place that picks the adapter.

const hour = 60 * 60 * 1000

/** An item's state and what goes with it; `undefined`: not listed (cancelled, a dry run). */
type Standing = Pick<MergesItem, 'state' | 'since' | 'failedAt' | 'failure' | 'cause'>

const pullUrl = (repo: string, pr: number) => `https://github.com/${repo}/pull/${pr}`

/** Whether a run holds the box or needs none of it: not waiting for a slot. */
const isAdmitted = (run: QueueRun) => run.state === 'admitted' || run.state === 'skipped'

/**
 * A gate run the box has not picked up ten minutes after its dispatch while the minter polled with
 * a slot free (merge-queue#25's `stalled`): stuck.
 */
const isStalled = (run: QueueRun) => run.state === 'stalled'

const isJobState = Schema.is(MergesJobState)

/** A job's state; one Vltra does not know is `other` (shown as finished). */
const jobState = (state: string): MergesJobState => (isJobState(state) ? state : 'other')

const toRun = (run: QueueRun): MergesRun => ({
  id: run.id,
  class: run.lane,
  admitted: isAdmitted(run),
  jobs: run.jobs.map(job => ({ name: job.name, state: jobState(job.state) })),
  status: run.status,
  workflow: run.workflow,
  stages: run.stages?.map(stage => stage.name)
})

/** A workflow that smoke-tests a deploy (o-o's `dev-smoke`): its `main` run is smoke-testing. */
const isSmoke = (workflow: string | undefined) =>
  workflow !== undefined && /(^|[^a-z])smoke([^a-z]|$)/i.test(workflow)

/** A refusal in a few words: `merge conflict`, `head moved`. */
const refusalWords = new Map([
  ['BAD_REQUEST', 'bad request'],
  ['NOT_OPEN', 'not open'],
  ['WRONG_BASE', 'wrong base'],
  ['HEAD_MOVED', 'head moved'],
  ['TIP_MOVED', 'base moved'],
  ['MERGE_CONFLICT', 'merge conflict'],
  ['CI_DEFINITION_CHANGED', 'workflows changed'],
  ['NOT_GATE_ONLY', 'not gate-only'],
  ['CONFIG_INVALID', 'config invalid']
])

/** Where a gate failed, as its meta line says it: `failed at prepare`, `failed at land`. */
const gateStageWords = new Map([
  ['queued', 'prepare'],
  ['preparing', 'prepare'],
  ['gate', 'gate'],
  ['checks', 'checks'],
  ['required', 'required checks'],
  ['landing', 'land'],
  ['merged', 'land'],
  ['deploy', 'deploy'],
  ['done', 'deploy']
])

const viewStageWords: Readonly<Record<ViewStage, string>> = {
  waiting: 'prepare',
  gate: 'gate',
  merged: 'land',
  deploy: 'deploy',
  smoke: 'smoke'
}

/** A failure's own words over one line of cause: `GitHub 404: a flake…` splits at its first `: `. */
const failureOf = (detail: string | undefined): Pick<MergesItem, 'failure' | 'cause'> => {
  if (detail === undefined || detail === '') return {}

  const split = detail.indexOf(': ')

  return split > 0 && split <= 24
    ? { failure: detail.slice(0, split), cause: detail.slice(split + 2) }
    : { cause: detail }
}

/** A refusal: its reason in words, its detail (`the merge conflicts in …: merge the base…`) as cause. */
const refusalCause = (detail: string) => {
  const split = detail.indexOf(': ')

  return split > 0 ? `${detail.slice(0, split)} › ${detail.slice(split + 2)}` : detail
}

/** The required checks that failed on its head, by name: `districts-release`. */
const failedChecks = (entry: QueueEntry) =>
  (entry.requiredChecks ?? []).filter(check => check.state === 'failure').map(check => check.name)

/** The checks that failed, named on a cause line: `districts-release failed on the head`. */
const failedOnHead = (failed: ReadonlyArray<string>) => `${failed.join(', ')} failed on the head`

/**
 * A required check red on the head before the gate run: `required check` (`failed at prepare:
 * required check`, as short as a merge conflict's), its cause line naming the check, then
 * merge-queue's advice (`districts-release failed on the head › fix or re-run it, then queue it
 * again`); without the checks' states, merge-queue's words.
 */
const requiredRefusal = (
  entry: QueueEntry,
  detail: string
): Pick<Standing, 'failure' | 'cause'> => {
  const failed = failedChecks(entry)
  const advice = detail.lastIndexOf(': ')

  return {
    failure: 'required check',
    cause:
      failed.length === 0 || advice < 0
        ? refusalCause(detail)
        : `${failedOnHead(failed)} › ${detail.slice(advice + 2)}`
  }
}

/** A merged entry: deploying or smoke-testing while watched, then deployed or failed; else merged. */
const mergedStanding = (entry: QueueEntry): Standing => {
  const { deploy } = entry

  if (deploy === undefined) return { state: 'merged', since: entry.stageAt }

  if (DeployWatch.guards.Watching(deploy)) {
    return { state: entry.stage === 'smoke' ? 'smoke-testing' : 'deploying', since: deploy.since }
  }

  return entry.outcome === 'failed'
    ? {
        state: 'failed',
        since: deploy.endedAt,
        failedAt: entry.stage === 'smoke' ? 'smoke' : 'deploy',
        cause: deploy.outcome.detail
      }
    : { state: 'deployed', since: deploy.endedAt }
}

/** Its gate run's place: testing once admitted, waiting for a slot, else still starting. */
const gatingStanding = (entry: StatusEntry, run: QueueRun | undefined): Standing => {
  if (run === undefined) return { state: 'starting', since: entry.stageAt }

  if (isStalled(run)) return { state: 'stuck', since: entry.stageAt }

  return isAdmitted(run)
    ? { state: 'testing', since: run.runningSince ?? run.startedAt ?? entry.stageAt }
    : { state: 'waiting-slot', since: run.startedAt ?? entry.stageAt }
}

/** A `merge-queue` entry's one state, from its gate's own stage and outcome. */
const queueStanding = (entry: QueueEntry, run: QueueRun | undefined): Standing | undefined => {
  if (entry.state === 'cancelled') return undefined

  if (entry.state === 'waiting') return { state: 'next-to-merge', since: entry.startedAt }

  const { result } = entry

  if (result !== undefined) {
    return GateOutcome.match(result, {
      DryPassed: (): Standing | undefined => undefined,
      Refused: (refusal): Standing => ({
        state: 'failed',
        since: entry.updatedAt,
        failedAt: 'prepare',
        ...(refusal.reason === 'REQUIRED_CHECK_FAILED'
          ? requiredRefusal(entry, refusal.detail)
          : {
              // One Vltra does not know, in its own words: `SOME_REASON` → `some reason`.
              failure:
                refusalWords.get(refusal.reason) ??
                refusal.reason.toLowerCase().replaceAll('_', ' '),
              cause: refusalCause(refusal.detail)
            })
      }),
      Failed: (failure): Standing => {
        const failed = failure.stage === 'required' ? failedChecks(entry) : []

        return {
          state: 'failed',
          since: entry.updatedAt,
          failedAt: gateStageWords.get(failure.stage) ?? failure.stage,
          // A required check red: named on the cause line; else merge-queue's words.
          ...(failed.length === 0 ? failureOf(failure.detail) : { cause: failedOnHead(failed) })
        }
      },
      Merged: () => mergedStanding(entry)
    })
  }

  switch (entry.gateStage) {
    case 'queued':
    case 'preparing':
      return { state: 'starting', since: entry.stageAt }
    case 'gate':
      return gatingStanding(entry, run)
    case 'checks':
      return { state: 'checking', since: entry.stageAt }
    case 'required':
      return { state: 'waiting-required', since: entry.stageAt }
    case 'landing':
      return { state: 'landing', since: entry.stageAt }
    case 'merged':
    case 'deploy':
    case 'done':
      return mergedStanding(entry)
    default:
      // A stage Vltra does not know: the view's stage and outcome say it.
      return viewStanding(entry, run)
  }
}

/** A tm.sh entry's one state (or a `merge-queue` one's past what Vltra knows), from its view's stage and outcome. */
const viewStanding = (entry: StatusEntry, run: QueueRun | undefined): Standing | undefined => {
  if (entry.outcome === 'stopped') return undefined

  if (entry.stage === 'waiting') return { state: 'next-to-merge', since: entry.startedAt }

  if (entry.outcome === 'failed') {
    return {
      state: 'failed',
      since: entry.updatedAt,
      failedAt: viewStageWords[entry.stage],
      ...failureOf(entry.detail)
    }
  }

  switch (entry.stage) {
    case 'gate':
      return gatingStanding(entry, run)
    case 'merged':
      return { state: 'merged', since: entry.stageAt }
    case 'deploy':
    case 'smoke':
      return entry.outcome === 'passed'
        ? { state: 'deployed', since: entry.updatedAt }
        : {
            state: entry.stage === 'smoke' ? 'smoke-testing' : 'deploying',
            since: entry.stageAt
          }
  }
}

/** `… (#850)` at a squash commit's end. */
const squashNumber = (title: string) => {
  const match = /\(#(\d+)\)\s*$/.exec(title)

  return match?.[1] === undefined ? undefined : Number(match[1])
}

/**
 * The pull request a push to `main` merged: its squash title's `(#N)`, else the merged entry whose
 * title the run's (GitHub cuts it with `…`) begins.
 */
const mergeOf = (
  repo: string,
  title: string | undefined,
  merged: ReadonlyArray<StatusEntry>
): number | undefined => {
  if (title === undefined) return undefined

  const number = squashNumber(title)

  if (number !== undefined) return number

  const head = title.endsWith('…') ? title.slice(0, -1) : title

  return merged.find(
    entry =>
      entry.repo === repo &&
      entry.title !== undefined &&
      (entry.title === head || (head !== title && entry.title.startsWith(head)))
  )?.pr
}

/** The pull request a waiting merge comes after: `waits for #813's gate in magoz/o-o` → 813. */
const waitsFor = (detail: string) => {
  const match = /^waits for #(\d+)\b/.exec(detail)

  return match?.[1] === undefined ? undefined : Number(match[1])
}

/** A merge's item: its state, the gate run it holds on the box, the one it comes after. */
const entryItem = (
  entry: StatusEntry,
  standing: Standing,
  run: QueueRun | undefined
): MergesItem => ({
  key: `${entry.repo}#${entry.pr}`,
  repo: entry.repo,
  kind: 'merge',
  pr: entry.pr,
  title: entry.title ?? run?.title,
  url: pullUrl(entry.repo, entry.pr),
  ...standing,
  run: run === undefined ? undefined : toRun(run),
  history: (entry.source === 'merge-queue' ? entry.history : undefined) ?? run?.history,
  requiredChecks: entry.source === 'merge-queue' ? entry.requiredChecks : undefined
})

/** A box run no merge holds: a pull request's, a push to `main`'s, a gate's (tm.sh's), another. */
const runItem = (run: QueueRun, merged: ReadonlyArray<StatusEntry>, now: number): MergesItem => {
  const main = run.event === 'push' && run.branch === 'main'

  const kind =
    run.event === 'pull_request' && run.pr !== undefined
      ? 'pr'
      : run.event === 'gate' && run.pr !== undefined
        ? 'merge'
        : main
          ? 'main'
          : 'other'

  const admitted = isAdmitted(run)

  return {
    key: `${run.repo}@${run.id}`,
    repo: run.repo,
    kind,
    pr: kind === 'pr' || kind === 'merge' ? run.pr : undefined,
    // Before GitHub's title is read: its branch (`main` and a PR's number say themselves; a
    // listener's run may come with neither, `run`).
    title:
      run.title ?? (main || run.pr !== undefined || run.branch === '' ? undefined : run.branch),
    url: run.url,
    state: admitted
      ? main && isSmoke(run.workflow)
        ? 'smoke-testing'
        : 'testing'
      : isStalled(run)
        ? 'stuck'
        : 'waiting-slot',
    since: (admitted ? run.runningSince : undefined) ?? run.startedAt ?? now,
    run: toRun(run),
    mergeOf: main ? mergeOf(run.repo, run.title, merged) : undefined
  }
}

/**
 * `main`'s latest failed run on the box, in the last hour, unless a later push to `main` of its
 * repository is in the queue (it tests again).
 */
const mainFailure = (
  failure: BoxFailure | undefined,
  runs: ReadonlyArray<QueueRun>,
  merged: ReadonlyArray<StatusEntry>,
  now: number
): ReadonlyArray<MergesItem> => {
  if (failure === undefined || failure.event !== 'push' || failure.branch !== 'main') return []

  if (failure.at < now - hour) return []

  const again = runs.some(
    run =>
      run.repo === failure.repo &&
      run.event === 'push' &&
      run.branch === 'main' &&
      (run.startedAt === undefined || run.startedAt > failure.at)
  )

  if (again) return []

  const cause = [failure.test, failure.message].filter(part => part !== undefined).join(' › ')

  return [
    {
      key: `${failure.repo}@${failure.id}`,
      repo: failure.repo,
      kind: 'main',
      title: failure.title,
      url: failure.url,
      state: 'failed',
      since: failure.at,
      failedAt: failure.job ?? 'a job',
      failure: failure.step,
      cause: cause === '' ? undefined : cause,
      mergeOf: mergeOf(failure.repo, failure.title, merged)
    }
  ]
}

/** Each repository's merges, one per pull request: its newest (a queue lists it first). */
const latestEntries = (status: Status) =>
  status.queues.flatMap(queue => {
    const seen = new Set<number>()

    return queue.entries.filter(entry => {
      if (seen.has(entry.pr)) return false

      seen.add(entry.pr)

      return true
    })
  })

const isMerged = (entry: StatusEntry) =>
  entry.source === 'merge-queue'
    ? entry.result !== undefined && GateOutcome.guards.Merged(entry.result)
    : entry.stage !== 'waiting' && entry.stage !== 'gate'

/**
 * `/api/status` as the list: the box's queue in its order (a gate run as its merge's item, a merge
 * with no run yet `next to merge` after the one it waits for, or starting; the runs no merge holds;
 * a skipped run only as its merge's), then the merges `queue` does not hold (past their gate run, or
 * all of them where no minter runs), then `main`'s failure of the last hour.
 */
export const fromQueue = (status: Status, now: number): MergesStatus => {
  const entries = latestEntries(status)

  const byId = new Map(
    entries.flatMap(entry => (entry.source === 'merge-queue' ? [[entry.id, entry] as const] : []))
  )

  const merged = entries.filter(isMerged)
  const queueItems = status.queue?.items ?? []
  const runs = queueItems.flatMap(item => (item.kind === 'run' ? [item] : []))
  const held = new Set<StatusEntry>()

  const queued = queueItems.flatMap((item): ReadonlyArray<MergesItem> => {
    const entry = item.entry === undefined ? undefined : byId.get(item.entry)

    if (entry !== undefined) held.add(entry)

    if (item.kind === 'merge') {
      return [
        {
          key: `${item.repo}#${item.pr}`,
          repo: item.repo,
          kind: 'merge',
          pr: item.pr,
          title: item.title ?? entry?.title,
          url: pullUrl(item.repo, item.pr),
          history: item.history ?? (entry?.source === 'merge-queue' ? entry.history : undefined),
          stages: item.stages?.map(stage => stage.name),
          ...(item.state === 'preparing'
            ? { state: 'starting', since: entry?.stageAt ?? item.queuedAt }
            : // Waiting, or a state Vltra does not know: not running yet.
              { state: 'next-to-merge', since: item.queuedAt, after: waitsFor(item.detail) })
        }
      ]
    }

    const standing = entry === undefined ? undefined : queueStanding(entry, item)

    if (entry !== undefined && standing !== undefined) return [entryItem(entry, standing, item)]

    return item.state === 'skipped' ? [] : [runItem(item, merged, now)]
  })

  const rest = entries.flatMap((entry): ReadonlyArray<MergesItem> => {
    if (held.has(entry)) return []

    const standing =
      entry.source === 'merge-queue'
        ? queueStanding(entry, undefined)
        : viewStanding(entry, undefined)

    return standing === undefined ? [] : [entryItem(entry, standing, undefined)]
  })

  const box = status.box

  return {
    at: status.updatedAt,
    polledAt: status.queue?.asOf,
    minter: status.queue?.minter,
    listener: status.queue?.listener,
    unreadable: status.unreadable === 0 ? undefined : status.unreadable,
    slots: box?.box.slots,
    history: box?.box.history,
    full: box?.box.full,
    light: box?.box.light,
    budgets: box?.box.listener,
    items: [...queued, ...rest, ...mainFailure(box?.latestFailure, runs, merged, now)]
  }
}

/** The adapter the list is built with. */
export const mergesOf: (status: Status, now: number) => MergesStatus = fromQueue

/** `GET /api/vltra/merges`'s answer: `merge-queue`'s status, read now, as the list. */
export const loadMerges = Effect.gen(function* () {
  const status = yield* (yield* MergeQueue).status

  return mergesOf(status, yield* Clock.currentTimeMillis)
})
