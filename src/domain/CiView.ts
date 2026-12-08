import type { CiFailure, CiPressure, CiRun, CiSummary, GateEntry, MergeQueue } from './Ci.ts'

// The CI indicator's and its popover's words (DESIGN.md "CI"), pure: the header's and the phone's
// readings, a run's place, durations, the merge queue's rows.

/**
 * The header's reading: runs admitted and waiting, the red mark while the latest finished run
 * failed, quiet (dimmed, `CI` alone) when nothing runs or waits.
 */
export const ciReading = (ci: CiSummary) => ({
  running: ci.running.length,
  waiting: ci.waiting.length,
  failed: ci.failed,
  quiet: ci.running.length === 0 && ci.waiting.length === 0
})

export type CiReading = ReturnType<typeof ciReading>

/** The reading in words, the indicator's name: `CI: 2 running, 3 waiting, last run failed`. */
export const readingLabel = (reading: CiReading) =>
  `CI: ${reading.quiet ? 'idle' : `${reading.running} running, ${reading.waiting} waiting`}${
    reading.failed ? ', last run failed' : ''
  }`

const second = 1000

const minute = 60 * second

const hour = 60 * minute

/** How long: `45s`, `18m`, `1h 05m`. */
export const spanText = (ms: number) => {
  const span = Math.max(0, ms)

  if (span < minute) return `${Math.floor(span / second)}s`

  if (span < hour) return `${Math.floor(span / minute)}m`

  return `${Math.floor(span / hour)}h ${String(Math.floor((span % hour) / minute)).padStart(2, '0')}m`
}

/** `magoz/o-o` → `o-o`. */
export const repoName = (repo: string) => repo.slice(repo.indexOf('/') + 1)

/**
 * Where a run runs, as its row names it: `#64` (a pull request), `gate/pr-820` (the merge gate's
 * dispatch), `push main`, else its branch.
 */
export const runPlace = (run: Pick<CiRun, 'event' | 'branch' | 'pr'>) => {
  if (run.event === 'gate') return run.branch

  if (run.event === 'push') return `push ${run.branch}`

  if (run.event === 'pull_request' && run.pr !== undefined) return `#${run.pr}`

  return run.branch
}

/**
 * What follows the place: the gate's PR and title (`#820 Schedules`), else the title (a pull
 * request's or the head commit's).
 */
export const runTitle = (run: Pick<CiRun, 'event' | 'pr' | 'title'>) =>
  run.event === 'gate' && run.pr !== undefined ? `#${run.pr} ${run.title}` : run.title

/**
 * A job's chip: its matrix value or its name, a shard's `1/1` and `(all)` dropped (`unit (all)` →
 * `unit`, `e2e (chromium 1/1)` → `e2e chromium`).
 */
export const jobLabel = (name: string) =>
  name
    .replace(/\s+\d+\/\d+\)$/, ')')
    .replace(/\s*\(all\)$/, '')
    .replace(/^(.+?) \((.+)\)$/, '$1 $2')

/** A running run's time: since its first job on the box started, else since it started. */
export const runElapsed = (run: CiRun, now: number) =>
  spanText(now - (run.runningSince ?? run.startedAt))

/** The popover's first line: `09:40 · slots 9/16 · full 2/2 · light 1/1`. */
export const boxLine = (ci: CiSummary) =>
  [
    `slots ${ci.box.slots.used}/${ci.box.slots.cap}`,
    `full ${ci.box.full.used}/${ci.box.full.cap}`,
    `light ${ci.box.light.used}/${ci.box.light.cap}`
  ].join(' · ')

/** A pressure figure: `12%`, under 10 with one decimal (`0.4%`). */
export const pressureText = (value: number) =>
  value >= 10 || value === 0 ? `${Math.round(value)}%` : `${value.toFixed(1)}%`

/** `avg10 / avg60 / avg300`, the box's three windows: `3.1 / 12% / 18%`. */
export const pressureWindows = (pressure: CiPressure) =>
  [pressure.avg10, pressure.avg60, pressure.avg300].map(pressureText).join(' · ')

/**
 * Pressure past the load rule's limits (the owner's: heavy suites wait above memory `some` avg60
 * 5% or CPU 25%) shows in red.
 */
export const pressureLimits = { cpu: 25, memory: 5 } as const

export const isPressed = (pressure: CiPressure | undefined, limit: number) =>
  pressure !== undefined && pressure.avg60 > limit

/** The minter's answers are this old (its last poll); a note past a minute. */
export const staleText = (ci: CiSummary) =>
  ci.polledAt === undefined
    ? 'minter not polling'
    : ci.at - ci.polledAt > minute
      ? `minter polled ${spanText(ci.at - ci.polledAt)} ago`
      : undefined

/** The merge queue's rows the popover lists before `+N more`. */
export const queueShown = 3

const stageWords: Readonly<Record<GateEntry['stage'], string>> = {
  waiting: 'waiting',
  gate: 'gate',
  merged: 'merged',
  deploy: 'deploy',
  smoke: 'smoke'
}

/** The gate's stages in order, for the pills. */
export const gateStages: ReadonlyArray<GateEntry['stage']> = [
  'waiting',
  'gate',
  'merged',
  'deploy',
  'smoke'
]

/**
 * A pull request's state in the queue: `gate 3m` (the stage and how long it has been there),
 * `failed at gate`, `stopped at gate` (its `tm.sh` is gone), `deployed` / `merged` (passed), each
 * `dry` when only a dry run.
 */
export const gateStateText = (entry: GateEntry, now: number) => {
  const stage = stageWords[entry.stage]

  const text =
    entry.outcome === 'active'
      ? `${stage} ${spanText(now - entry.updatedAt)}`
      : entry.outcome === 'failed'
        ? `failed at ${stage}`
        : entry.outcome === 'stopped'
          ? `stopped at ${stage}`
          : entry.dry
            ? 'passed'
            : entry.stage === 'merged'
              ? 'merged'
              : 'deployed'

  return entry.dry ? `${text} · dry` : text
}

/**
 * The queue as the popover shows it: the first three (`queueShown`), then `+3 more` with how many
 * of them are still going; `count` is every pull request still in the gate or after it.
 */
export const queueView = (queue: MergeQueue) => {
  const going = queue.entries.filter(entry => entry.outcome === 'active')
  const rest = queue.entries.slice(queueShown)

  return {
    shown: queue.entries.slice(0, queueShown),
    more: rest.length,
    moreText:
      rest.length === 0
        ? undefined
        : `+${rest.length} more: ${rest.map(entry => `#${entry.pr}`).join(', ')}`,
    count: going.length
  }
}

/** The failure's heading time and what it says, `e2e (chromium)` then the cause. */
export const failureLines = (failure: CiFailure) => ({
  job: failure.job ?? 'a job failed',
  cause: failure.test ?? failure.step,
  message: failure.message
})
