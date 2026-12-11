import { ageText, barParts } from './HostView.ts'
import type { BarPart, BlockFigure, LegendEntry } from './HostView.ts'
import type {
  MergesCount,
  MergesItem,
  MergesJob,
  MergesRun,
  MergesState,
  MergesStatus
} from './Merges.ts'

// The Merges reading's and its popover's words (DESIGN.md "Merges"), pure: the header's reading, the
// header's facts, the SLOTS and RUNNERS blocks, the one list split into groups, WAITING and
// MERGED · LAST HOUR, each item's title, meta line, stage squares and figures.

const second = 1000

const minute = 60 * second

const hour = 60 * minute

/** `magoz/o-o` → `o-o`. */
export const repoName = (repo: string) => repo.slice(repo.indexOf('/') + 1)

/**
 * A title without its conventional-commit prefix (`fix(apps): `, `feat!: `) and its squash
 * number (` (#850)`): `kit lows from #808: digest over the imported kit module`.
 */
export const cleanTitle = (title: string) =>
  title.replace(/^[a-z]+(\([^)]*\))?!?:\s+/, '').replace(/\s+\(#\d+\)$/, '')

/**
 * An item's title row: `#850 kit lows…`, `main · no zone's wall date…`, else its title; before its
 * title is read `#850`, `main`, `run`.
 */
export const itemTitle = (item: MergesItem) => {
  const title = item.title === undefined ? undefined : cleanTitle(item.title)
  const lead = item.pr !== undefined ? `#${item.pr}` : item.kind === 'main' ? 'main' : undefined
  const parts = [lead, title].filter(part => part !== undefined)

  return parts.length === 0 ? 'run' : parts.join(item.pr === undefined ? ' · ' : ' ')
}

/** What an item is, in its meta line. */
const kindWords: Readonly<Record<MergesItem['kind'], string>> = {
  merge: 'merge',
  pr: 'pr',
  main: 'main',
  other: 'run'
}

/** What is merging, the bold groups; the rest are WAITING's, FAILED's or MERGED's. */
const groupStates: ReadonlySet<MergesState> = new Set([
  'testing',
  'starting',
  'checking',
  'waiting-required',
  'landing',
  'deploying',
  'smoke-testing'
])

/** WAITING's: for a slot, stuck there (in the queue's order still), next to merge. */
const waitingStates: ReadonlySet<MergesState> = new Set(['waiting-slot', 'stuck', 'next-to-merge'])

/**
 * A gate run the box has not picked up (merge-queue's `stalled`): red, a failure of the reading's,
 * with what to do (`stuckHint`).
 */
export const isStuck = (item: Pick<MergesItem, 'state'>) => item.state === 'stuck'

/** A stuck item's one line of what to do. */
export const stuckHint = 'not picked up by box: cancel and queue again'

const mergedStates: ReadonlySet<MergesState> = new Set(['deployed', 'merged'])

/** A merge or `main` that failed: red in the header. */
export const isFailure = (item: MergesItem) =>
  item.state === 'failed' && (item.kind === 'merge' || item.kind === 'main')

/** MERGED · LAST HOUR shows this many rows, then `N more`. */
export const mergedShown = 3

/**
 * The one list in the popover's parts, top to bottom (the owner's order, 2026-12-08): what is
 * merging (the groups: testing, starting, checking, waiting for required checks, landing,
 * deploying, smoke-testing, in the list's order), what waits (WAITING: for a slot or next to merge,
 * in the queue's order), then what ended: what failed (newest first) and what merged in the last
 * hour (newest first).
 */
export const mergesSections = (status: MergesStatus, now: number) => {
  const groups = status.items.filter(item => groupStates.has(item.state))

  const failed = status.items
    .filter(item => item.state === 'failed')
    .toSorted((left, right) => right.since - left.since)

  const merged = status.items
    .filter(item => mergedStates.has(item.state) && item.since >= now - hour)
    .toSorted((left, right) => right.since - left.since)

  return {
    groups,
    waiting: status.items.filter(item => waitingStates.has(item.state)),
    merged: merged.slice(0, mergedShown),
    mergedCount: merged.length,
    more: Math.max(0, merged.length - mergedShown),
    failed
  }
}

export type MergesSections = ReturnType<typeof mergesSections>

/**
 * Waiting for the base's other required checks, each with its state: `waiting for districts-release
 * (pending)`; `waiting for required checks` before they are read.
 */
const requiredText = (checks: MergesItem['requiredChecks']) =>
  checks === undefined || checks.length === 0
    ? 'waiting for required checks'
    : `waiting for ${checks.map(check => `${check.name} (${check.state})`).join(', ')}`

/** An item's state in words: `testing`, `waiting for a slot`, `next to merge, after #850`… */
export const stateText = (item: MergesItem): string => {
  switch (item.state) {
    case 'waiting-slot':
      return 'waiting for a slot'
    case 'next-to-merge':
      return item.after === undefined ? 'next to merge' : `next to merge, after #${item.after}`
    case 'starting':
      return 'starting its tests'
    case 'waiting-required':
      return requiredText(item.requiredChecks)
    case 'failed':
      return `failed at ${item.failedAt ?? 'a step'}${item.failure === undefined ? '' : `: ${item.failure}`}`
    default:
      return item.state
  }
}

/** How long since `since`: `4m`. */
export const sinceText = (since: number, now: number) => ageText(Math.max(0, now - since) / second)

const queuedJobs = (item: MergesItem) =>
  (item.run?.jobs ?? []).filter(job => job.state === 'queued').length

/**
 * What follows an item's state in its meta line: a failure's age (`18s ago`), the steps a merge
 * still has (`then checks › land › deploy › smoke`), a deploy's gate jobs still queued, the merge a
 * `main` run tests (`after #848 merged`).
 */
export const metaTail = (item: MergesItem, now: number): string | undefined => {
  if (item.state === 'failed') return `${sinceText(item.since, now)} ago`

  if (item.kind !== 'merge') {
    // A run's own: its workflow (`dev-smoke`), the merge a push to `main` tests.
    const parts = [
      item.run?.workflow,
      item.kind === 'main' && item.mergeOf !== undefined
        ? `after #${item.mergeOf} merged`
        : undefined
    ].filter(part => part !== undefined)

    return parts.length === 0 ? undefined : parts.join(' · ')
  }

  switch (item.state) {
    case 'starting':
    case 'testing':
      return 'then checks › land › deploy › smoke'
    case 'checking':
    case 'waiting-required':
      return 'then land › deploy › smoke'
    case 'landing':
      return 'then deploy › smoke'
    case 'deploying':
    case 'smoke-testing': {
      const queued = queuedJobs(item)

      return queued === 0 ? undefined : `${queued} ${queued === 1 ? 'job' : 'jobs'} still queued`
    }

    default:
      return undefined
  }
}

/** The meta line's parts: `o-o`, `merge`, then the state (in ink, red when failed), its tail. */
export const metaParts = (item: MergesItem, now: number) => ({
  lead: `${repoName(item.repo)} · ${kindWords[item.kind]} · `,
  state: stateText(item),
  tail: metaTail(item, now)
})

/** A stage square: running in ink, done in grey, not started an outline, failed in red. */
export type StageStatus = 'running' | 'done' | 'waiting' | 'failed'

export type Stage = {
  readonly key: string
  /** `e2e`, `e2e ×2` for two jobs of that name in that status. */
  readonly name: string
  readonly status: StageStatus
}

const stageStatus = (job: MergesJob): StageStatus | undefined => {
  switch (job.state) {
    case 'running':
      return 'running'
    case 'success':
    case 'cancelled':
    // A state Vltra does not know: finished, as far as it can tell.
    case 'other':
      return 'done'
    case 'failure':
      return 'failed'
    case 'queued':
      return 'waiting'
    case 'skipped':
      return undefined
  }
}

/** A job's stage name: its matrix's `(…)` dropped, so a matrix's jobs are one stage. */
export const stageName = (name: string) => name.replace(/\s*\([^)]*\)$/, '')

/** Jobs as legend entries, in order: one name in one status as one (`e2e ×2`); the skipped counted. */
const groupJobs = (jobs: ReadonlyArray<MergesJob>, name: (job: MergesJob) => string) => {
  const counts = new Map<string, { name: string; status: StageStatus; count: number }>()
  let skipped = 0

  for (const job of jobs) {
    const status = stageStatus(job)

    if (status === undefined) {
      skipped += 1
    } else {
      const shown = name(job)
      const key = `${shown}:${status}`
      const known = counts.get(key)

      counts.set(key, { name: shown, status, count: (known?.count ?? 0) + 1 })
    }
  }

  const stages: ReadonlyArray<Stage> = Array.from(counts, ([key, stage]) => ({
    key,
    name: stage.count === 1 ? stage.name : `${stage.name} ×${stage.count}`,
    status: stage.status
  }))

  return { stages, skipped }
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether a job GitHub lists is one of a workflow's stage: its name, a matrix's (`unit (…)` matches
 * `unit (1/3)`: the file's expression left as `…`), or a called workflow's (`<stage> / <job>`).
 */
export const isStageJob = (stage: string, job: string) =>
  new RegExp(`^${escapeRegExp(stage).replaceAll('…', '.*')}$`).test(job) ||
  job.startsWith(`${stage} / `)

/**
 * A stage whose whole name is an expression (`…`, `… (…)`): it would match any job, so it takes
 * only what the named stages leave.
 */
const isOnlyExpression = (stage: string) => stage.replace(/[…\s()/,-]/g, '') === ''

/** The states past a merge's gate run: its run has ended (merge-queue sends no run status yet). */
const endedStates: ReadonlySet<MergesState> = new Set([
  'checking',
  'waiting-required',
  'landing',
  'deploying',
  'smoke-testing',
  'deployed',
  'merged',
  'failed'
])

/** Whether an item's state says its run has ended: a merge past its gate run. */
export const runEnded = (item: Pick<MergesItem, 'kind' | 'state'>) =>
  item.kind === 'merge' && endedStates.has(item.state)

/**
 * Whether an item's run has completed: GitHub's word on it (`completed`) once `merge-queue` sends
 * it, else its item's state (`runEnded`).
 */
export const runCompleted = (item: Pick<MergesItem, 'kind' | 'state' | 'run'>) =>
  item.run?.status === undefined ? runEnded(item) : item.run.status === 'completed'

/**
 * A run's stage squares. With its workflow's stages (once read): each stage in the file's order,
 * its jobs by status (`e2e ×2`), a stage no job is yet not started (an outline: a waiting run's
 * stages before GitHub lists its jobs), or, once the run has `ended` (`runCompleted`), not run
 * (an `if:` kept it out; only counted, `+1 not run`); jobs of no stage after. A stage named by an
 * expression alone takes only the jobs the named stages leave, shown by their own names. Without stages, its jobs in GitHub's
 * order. The skipped only counted (`+3 skipped`).
 */
export const stageLegend = (run: Pick<MergesRun, 'jobs' | 'stages'>, ended = false) => {
  const { jobs, stages } = run

  if (stages === undefined || stages.length === 0) {
    return { ...groupJobs(jobs, job => stageName(job.name)), notRun: 0 }
  }

  // The named stages claim their jobs first, the expression-only ones after; shown in file order.
  const claimed = new Set<MergesJob>()

  const order = stages
    .map((stage, index) => ({ stage, index }))
    .toSorted(
      (left, right) => Number(isOnlyExpression(left.stage)) - Number(isOnlyExpression(right.stage))
    )

  const matchedBy = new Map<number, ReadonlyArray<MergesJob>>()

  for (const { stage, index } of order) {
    const matched = jobs.filter(job => !claimed.has(job) && isStageJob(stage, job.name))

    for (const job of matched) claimed.add(job)

    matchedBy.set(index, matched)
  }

  let skipped = 0
  let notRun = 0

  const declared = stages.flatMap((stage, index): ReadonlyArray<Stage> => {
    const matched = matchedBy.get(index) ?? []
    const name = stageName(stage)

    if (matched.length === 0) {
      if (ended) notRun += 1

      return ended ? [] : [{ key: `${index}:${name}:waiting`, name, status: 'waiting' }]
    }

    // A stage named by an expression alone shows its jobs' own names (`lint`, not `…`).
    const grouped = groupJobs(
      matched,
      isOnlyExpression(stage) ? job => stageName(job.name) : () => name
    )

    skipped += grouped.skipped

    return grouped.stages.map(stage => ({ ...stage, key: `${index}:${stage.key}` }))
  })

  const rest = groupJobs(
    jobs.filter(job => !claimed.has(job)),
    job => stageName(job.name)
  )

  return { stages: [...declared, ...rest.stages], skipped: skipped + rest.skipped, notRun }
}

/**
 * An item's figures in the SLOTS · DONE · AGE columns: its jobs running (each a slot), its jobs
 * done of those not skipped, its age; a row without a run on the box has its age only.
 */
export const itemFigures = (item: MergesItem, now: number) => {
  const jobs = (item.run?.jobs ?? []).filter(job => job.state !== 'skipped')
  const age = sinceText(item.since, now)

  if (item.run === undefined || jobs.length === 0) {
    return { slots: undefined, done: undefined, age }
  }

  const running = jobs.filter(job => job.state === 'running').length
  const done = jobs.filter(job => job.state !== 'running' && job.state !== 'queued').length

  return { slots: String(running), done: `${done}/${jobs.length}`, age }
}

/** The legend's name for an item's run: `o-o #850`, `o-o main`, `prata run`. */
export const runLegendName = (item: MergesItem) =>
  `${repoName(item.repo)} ${item.pr !== undefined ? `#${item.pr}` : item.kind === 'main' ? 'main' : 'run'}`

/** `8` ` of 16`: the slots running a job, of the box's. */
export const slotsFigure = (slots: MergesCount): BlockFigure => ({
  value: String(slots.used),
  rest: ` of ${slots.cap}`,
  bad: false
})

/**
 * SLOTS's bar and legend: each run's jobs running (a slot each), the largest first, the free slots
 * after; the legend names each run (`o-o #850 5`).
 */
export const slotParts = (status: MergesStatus, slots: MergesCount) => {
  const shares = status.items.flatMap(item => {
    const running = (item.run?.jobs ?? []).filter(job => job.state === 'running').length

    return running === 0 ? [] : [{ key: item.key, value: running, name: runLegendName(item) }]
  })

  const parts = barParts({ shares, used: slots.used, capacity: slots.cap, over: 0 })
  const names = new Map(shares.map(share => [share.key, share.name]))

  return {
    parts: parts satisfies ReadonlyArray<BarPart>,
    legend: parts.flatMap((part): ReadonlyArray<LegendEntry> =>
      part.tone === 'empty' || part.tone === 'over'
        ? []
        : [
            {
              key: part.key,
              tone: part.tone,
              name: names.get(part.key) ?? 'other',
              value: part.value
            }
          ]
    )
  }
}

/** Runs waiting for a slot (GitHub started them, the box has not admitted them). */
export const waitingForSlot = (status: MergesStatus) =>
  status.items.filter(item => item.state === 'waiting-slot').length

/** A class of RUNNERS: its runs of its cap, its tone, what its legend adds (heavy's reserve). */
export type RunnerClass = {
  readonly name: string
  readonly tone: 1 | 2 | 3
  readonly count: MergesCount
  readonly extra?: string
}

/**
 * RUNNERS's classes: the listener's against their budgets once read (heavy, its gate reserve said,
 * light, tail; merge-queue#36: every slot is the listener's), else the minter's full and light;
 * none without either.
 */
export const runnerClasses = (
  status: Pick<MergesStatus, 'budgets' | 'full' | 'light'>
): ReadonlyArray<RunnerClass> | undefined => {
  const { budgets, full, light } = status

  if (budgets !== undefined)
    return [
      { name: 'heavy', tone: 1, count: budgets.heavy, extra: ` (reserve ${budgets.reserve})` },
      { name: 'light', tone: 2, count: budgets.light },
      { name: 'tail', tone: 3, count: budgets.tail }
    ]

  return full === undefined || light === undefined
    ? undefined
    : [
        { name: 'full', tone: 1, count: full },
        { name: 'light', tone: 2, count: light }
      ]
}

/** RUNNERS's figure: `3` ` of 3`, then ` · 1 waiting for a slot` or ` · none waiting`. */
export const runnersFigure = (classes: ReadonlyArray<RunnerClass>, waiting: number) => ({
  figure: {
    value: String(classes.reduce((total, runner) => total + runner.count.used, 0)),
    rest: ` of ${classes.reduce((total, runner) => total + runner.count.cap, 0)}`,
    bad: false
  } satisfies BlockFigure,
  note: waiting === 0 ? ' · none waiting' : ` · ${waiting} waiting for a slot`
})

/**
 * RUNNERS's bar (each class's runs, the free runners) and legend (`full 2/2`, `light 1/1`; `heavy
 * 5/11 (reserve 6)`, `light 2/3`, `tail 0/2`).
 */
export const runnerParts = (classes: ReadonlyArray<RunnerClass>) => {
  const free = Math.max(
    0,
    classes.reduce((total, runner) => total + runner.count.cap - runner.count.used, 0)
  )

  const parts: ReadonlyArray<BarPart> = [
    ...classes.flatMap(runner =>
      runner.count.used > 0
        ? [{ key: runner.name, value: runner.count.used, tone: runner.tone }]
        : []
    ),
    ...(free > 0 ? [{ key: 'empty', value: free, tone: 'empty' as const }] : [])
  ]

  const legend = classes.map((runner): LegendEntry & { readonly figure: string } => ({
    key: runner.name,
    tone: runner.tone,
    name: runner.name,
    value: runner.count.used,
    figure: `${runner.count.used}/${runner.count.cap}${runner.extra ?? ''}`
  }))

  return { parts, legend }
}

/**
 * Beside `Merges`: the repositories with something running or waiting, then how many merged this
 * hour (`o-o · prata · 5 merged this hour`); `idle` with neither.
 */
export const mergesFacts = (status: MergesStatus, now: number) => {
  const sections = mergesSections(status, now)

  const repos = [
    ...new Set([...sections.groups, ...sections.waiting].map(item => repoName(item.repo)))
  ]

  const facts = [
    ...repos,
    ...(sections.mergedCount === 0 ? [] : [`${sections.mergedCount} merged this hour`])
  ]

  return facts.length === 0 ? 'idle' : facts.join(' · ')
}

/** A read older than this dims the reading: `merge-queue` or Vltra's link has gone quiet. */
export const staleAfter = minute

/** Whether the box's scale-set listener is stopped (merge-queue#29). */
const listenerStoppedAt = (status: Pick<MergesStatus, 'listener'>) =>
  status.listener?.state === 'stopped' ? status.listener.at : undefined

/**
 * The popover's warnings about the box's scale-set listener: stopped (`box listener stopped 3m ago:
 * merges wait`, since its last write), and each repository it left out while running (`box left
 * eat out: scale set eat-gate: not found (404 Not Found)`, merge-queue#32; a list from a listener
 * not running is not said: it no longer holds).
 */
export const listenerWarnings = (
  status: Pick<MergesStatus, 'listener'>,
  now: number
): ReadonlyArray<string> => {
  const stoppedAt = listenerStoppedAt(status)

  return [
    ...(stoppedAt === undefined
      ? []
      : [`box listener stopped ${sinceText(stoppedAt, now)} ago: merges wait`]),
    ...(status.listener?.state === 'running' ? (status.listener.skipped ?? []) : []).map(
      skipped => `box left ${repoName(skipped.repo)} out: ${skipped.why}`
    )
  ]
}

/**
 * The header's reading: what runs (the groups), what waits, the merges and `main` that failed and
 * the gate runs stuck; idle with none of them; stale past a minute without a fresh read;
 * `listenerStopped` while the box's listener is stopped and a merge waits or is starting (red, as
 * a failure).
 */
export const mergesReading = (status: MergesStatus, now: number) => {
  const sections = mergesSections(status, now)
  // A stuck gate run waits in WAITING's order, but counts as a failure (it needs a hand).
  const stuck = sections.waiting.filter(isStuck).length
  const failed = sections.failed.filter(isFailure).length + stuck
  const running = sections.groups.length
  const waiting = sections.waiting.length - stuck

  // The listener stopped blocks the merges waiting or starting (their gates never start): red, said
  // in words.
  const listenerStopped =
    listenerStoppedAt(status) !== undefined &&
    status.items.some(
      item => item.kind === 'merge' && (waitingStates.has(item.state) || item.state === 'starting')
    )

  return {
    running,
    waiting,
    failed,
    listenerStopped,
    idle: running === 0 && waiting === 0 && failed === 0,
    stale: now - status.at > staleAfter
  }
}

/** Whether the reading's figures are red: a merge or `main` failed, a gate stuck, merges blocked. */
export const isAlarming = (reading: Pick<MergesReading, 'failed' | 'listenerStopped'>) =>
  reading.failed > 0 || reading.listenerStopped

export type MergesReading = ReturnType<typeof mergesReading>

/** The reading in words, its button's name: `Merges: 3 running, 2 waiting, 2 failed`. */
export const readingLabel = (reading: MergesReading) =>
  `Merges: ${
    reading.idle
      ? 'idle'
      : [
          `${reading.running} running`,
          `${reading.waiting} waiting`,
          ...(reading.failed === 0 ? [] : [`${reading.failed} failed`])
        ].join(', ')
  }${reading.listenerStopped ? ', box listener stopped' : ''}${
    reading.stale ? ', no fresh read for over a minute' : ''
  }`

/** The reading's name while `merge-queue` does not answer (`Merges` alone, muted). */
export const unreachableLabel = 'Merges: merge-queue unreachable'

/** The minter's states with no poll to run: every slot busy, or none of them its own. */
const quietMinter: ReadonlySet<string> = new Set(['busy', 'no-slots'])

/**
 * A quiet line when the box's queue is old: `box last polled 3m ago` (or `box not polling`, never
 * polled) once the minter stopped, or while it should poll (not `busy`, when every slot is busy and
 * no poll runs, nor `no-slots`, every slot the listener's) and its last poll is over a minute old;
 * nothing where no minter runs.
 */
export const minterNote = (status: MergesStatus) => {
  if (status.minter === undefined) return undefined

  const polled = status.polledAt
  const old = polled === undefined || status.at - polled > staleAfter

  if (status.minter !== 'stopped' && (quietMinter.has(status.minter) || !old)) return undefined

  return polled === undefined
    ? 'box not polling'
    : `box last polled ${sinceText(polled, status.at)} ago`
}

/** A quiet line when `merge-queue` sent items Vltra could not read: `1 item unreadable, left out`. */
export const unreadableNote = (status: MergesStatus) => {
  const count = status.unreadable ?? 0

  return count === 0 ? undefined : `${count} ${count === 1 ? 'item' : 'items'} unreadable, left out`
}

/** A stage square's status in words, for a screen reader: `running`, `done`… */
export const stageWords: Readonly<Record<StageStatus, string>> = {
  running: 'running',
  done: 'done',
  waiting: 'not started',
  failed: 'failed'
}

/** A requeued merge's event: `queued (normal) again after failed at gate: run gone (404)`. */
const isRequeue = (what: string) => / again after /.test(what)

/**
 * A quiet line a hover or the focus shows under a failed, stuck or requeued merge: its history's
 * last event once it failed or got stuck (`failed at gate: … · 3m ago`, merge-queue's note on a
 * stalled gate run), else how it was queued again (`queued (normal) again after failed at gate: run
 * gone (404) · 12m ago`); nothing for the others or without one.
 */
export const historyNote = (item: MergesItem, now: number) => {
  const history = item.history ?? []

  const event =
    item.state === 'failed' || isStuck(item) ? history.at(-1) : history.find(e => isRequeue(e.what))

  return event === undefined ? undefined : `${event.what} · ${sinceText(event.at, now)} ago`
}
