import { Option, Predicate, Schema } from 'effect'
import type { CiClass, CiEvent, CiJob, CiJobState } from '@/domain/Ci'

// GitHub's Actions answers as the CI indicator reads them (runs, jobs, runners, annotations):
// everything GitHub-shaped stops here, decoded with Schema; the rest sees Vltra's `@/domain/Ci`.

const NullableString = Schema.NullOr(Schema.String)

/** A workflow run (`GET repos/<repo>/actions/runs…`, `…/runs/<id>`). */
export const GitHubRun = Schema.Struct({
  id: Schema.Number,
  display_title: Schema.String,
  event: Schema.String,
  status: NullableString,
  conclusion: NullableString,
  head_branch: NullableString,
  run_attempt: Schema.Number,
  run_started_at: Schema.String,
  updated_at: Schema.String,
  html_url: Schema.String,
  /** Absent from lists asked with `exclude_pull_requests=true` (the minter's). */
  pull_requests: Schema.optional(Schema.Array(Schema.Struct({ number: Schema.Number })))
})

export type GitHubRun = typeof GitHubRun.Type

const GitHubStep = Schema.Struct({ name: Schema.String, conclusion: NullableString })

/** A job of a run's attempt (`…/runs/<id>/attempts/<n>/jobs`). */
export const GitHubJob = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  status: Schema.String,
  conclusion: NullableString,
  labels: Schema.Array(Schema.String),
  started_at: NullableString,
  completed_at: NullableString,
  steps: Schema.optional(Schema.Array(GitHubStep))
})

export type GitHubJob = typeof GitHubJob.Type

/** A self-hosted runner (`…/actions/runners`). */
export const GitHubRunner = Schema.Struct({
  name: Schema.String,
  status: Schema.String,
  busy: Schema.Boolean
})

export type GitHubRunner = typeof GitHubRunner.Type

/** A check run's annotation (`…/check-runs/<job id>/annotations`): a reporter's failure line. */
export const GitHubAnnotation = Schema.Struct({
  path: NullableString,
  start_line: Schema.NullOr(Schema.Number),
  annotation_level: Schema.String,
  message: NullableString,
  title: Schema.optional(NullableString)
})

export type GitHubAnnotation = typeof GitHubAnnotation.Type

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

/**
 * A list GitHub answers (`{ <field>: [...] }`, or a bare array): each item decoded on its own, so
 * one GitHub changed under Vltra leaves the rest; none when the answer is no such list.
 */
const items =
  <A, I>(schema: Schema.Codec<A, I>, field: string | undefined) =>
  (body: string): Option.Option<ReadonlyArray<A>> => {
    const decodeItem = Schema.decodeUnknownOption(schema)

    return Option.flatMap(decodeJson(body), json => {
      const list =
        field === undefined ? json : Predicate.hasProperty(json, field) ? json[field] : undefined

      return Array.isArray(list)
        ? Option.some(list.flatMap(item => Option.toArray(decodeItem(item))))
        : Option.none()
    })
  }

export const parseRunList = items(GitHubRun, 'workflow_runs')

export const parseRun = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubRun))

export const parseJobList = items(GitHubJob, 'jobs')

export const parseRunnerList = items(GitHubRunner, 'runners')

export const parseAnnotations = items(GitHubAnnotation, undefined)

/** The run's page on GitHub, only ever a `https://github.com/` address. */
export const runUrl = (repo: string, run: Pick<GitHubRun, 'id' | 'html_url'>) =>
  run.html_url.startsWith('https://github.com/')
    ? run.html_url
    : `https://github.com/${repo}/actions/runs/${run.id}`

// The API paths, exactly as the minter asks them (`bin/ci-runner-mint`): its kept answers are
// found by the path.

/** A repository's runs in one status, as the minter lists them. */
export const runListPath = (repo: string, status: 'queued' | 'pending' | 'in_progress') =>
  `repos/${repo}/actions/runs?status=${status}&per_page=100&exclude_pull_requests=true`

/** The jobs of a run's attempt, as the minter reads them. */
export const jobListPath = (repo: string, id: number, attempt: number) =>
  `repos/${repo}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`

/** One run (the minter reads it for an admitted run its lists missed; Vltra for its PR). */
export const runPath = (repo: string, id: number) => `repos/${repo}/actions/runs/${id}`

/** A repository's self-hosted runners, as the minter lists them. */
export const runnerListPath = (repo: string) => `repos/${repo}/actions/runners?per_page=100`

/** A repository's latest finished runs (Vltra's own read: the minter never lists them). */
export const finishedListPath = (repo: string) =>
  `repos/${repo}/actions/runs?status=completed&per_page=20&exclude_pull_requests=true`

/** A job's annotations (a job is a check run of the same id). */
export const annotationsPath = (repo: string, job: number) =>
  `repos/${repo}/check-runs/${job}/annotations`

/** The minter's labels (`config.env`): what a full and a light run's jobs ask for. */
export type BoxLabels = { readonly full: string; readonly light: string }

/** Which of the minter's queues a job is for (`box-light`, `box`), if any. */
export const jobClass = (job: GitHubJob, labels: BoxLabels): CiClass | undefined => {
  if (job.labels.includes(labels.light)) return 'light'

  if (job.labels.includes(labels.full)) return 'full'

  return undefined
}

/** A run's queue: full when any job asks for `box`, light when only `box-light`. */
export const runClass = (jobs: ReadonlyArray<GitHubJob>, labels: BoxLabels) => {
  const classes = jobs.map(job => jobClass(job, labels))

  if (classes.includes('full')) return 'full'

  return classes.includes('light') ? 'light' : undefined
}

const failed = new Set(['failure', 'timed_out', 'startup_failure'])

/** A job's chip: waiting to start, running, or how it ended. */
export const jobState = (job: GitHubJob): CiJobState => {
  if (job.status === 'in_progress') return 'running'

  if (job.status !== 'completed') return 'queued'

  if (job.conclusion === 'success') return 'success'

  if (job.conclusion !== null && failed.has(job.conclusion)) return 'failure'

  return job.conclusion === 'cancelled' ? 'cancelled' : 'skipped'
}

/** A finished run's conclusion that says it failed (a cancelled run did not). */
export const isFailure = (conclusion: string | null) =>
  conclusion !== null && failed.has(conclusion)

/** Still to run or running: a job that holds its run's place in the admission. */
export const isLive = (job: GitHubJob) => job.status !== 'completed'

/** The jobs on the box as chips, in GitHub's order. */
export const boxJobs = (jobs: ReadonlyArray<GitHubJob>, labels: BoxLabels): ReadonlyArray<CiJob> =>
  jobs.flatMap(job =>
    jobClass(job, labels) === undefined ? [] : [{ name: job.name, state: jobState(job) }]
  )

const gateBranch = /^gate\/pr-(\d+)$/

/** What started the run; the merge gate's dispatch on `gate/pr-<N>` is its own. */
export const eventOf = (run: GitHubRun): CiEvent => {
  if (run.event === 'pull_request' || run.event === 'push') return run.event

  if (run.event === 'workflow_dispatch') {
    return gateBranch.test(run.head_branch ?? '') ? 'gate' : 'dispatch'
  }

  return 'other'
}

/** The run's pull request: the gate branch's number, else the one GitHub names. */
export const prOf = (run: GitHubRun): number | undefined => {
  const gate = gateBranch.exec(run.head_branch ?? '')?.[1]

  if (gate !== undefined) return Number(gate)

  return run.pull_requests?.[0]?.number
}

/** An ISO time as epoch ms; none for GitHub's year-1 "not yet" and anything unreadable. */
export const timeOf = (value: string | null | undefined) => {
  const time = value === null || value === undefined ? Number.NaN : Date.parse(value)

  return Number.isFinite(time) && time > 0 ? time : undefined
}

/** When the run's first job on the box started; none while every one waits. */
export const runningSince = (jobs: ReadonlyArray<GitHubJob>, labels: BoxLabels) => {
  const starts = jobs.flatMap(job => {
    const started = timeOf(job.started_at)

    return jobClass(job, labels) !== undefined && job.status !== 'queued' && started !== undefined
      ? [started]
      : []
  })

  return starts.length === 0 ? undefined : Math.min(...starts)
}

/** An exit code says nothing a reporter's line would: those are skipped. */
const isExitLine = (annotation: GitHubAnnotation) =>
  /^Process completed with exit code \d+/.test(annotation.message ?? '')

/** The first line of a message, trimmed, at most `max` characters. */
const firstLine = (text: string, max = 240) => {
  const line = text.trim().split('\n')[0]?.trim() ?? ''

  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/**
 * A reporter's title without what the place already says: Vitest's `[unit] src/a.test.ts > suite >
 * test` becomes `suite > test`.
 */
const testTitle = (title: string | undefined, place: string | undefined) => {
  const bare = title?.replace(/^\[[^\]]*\]\s*/, '')

  return place !== undefined && bare?.startsWith(place) === true
    ? bare.slice(place.length).replace(/^\s*>\s*/, '')
    : bare
}

/**
 * What a failed job's annotations say: the first failure a reporter left (a test's file and line,
 * its title), not the runner's own "exit code" line; none without one.
 */
export const failureCause = (annotations: ReadonlyArray<GitHubAnnotation>) => {
  const annotation = annotations.find(
    candidate => candidate.annotation_level === 'failure' && !isExitLine(candidate)
  )

  if (annotation === undefined) return undefined

  const path = annotation.path ?? ''
  const place = path === '' || path.startsWith('.github') ? undefined : path
  const title = testTitle(annotation.title ?? undefined, place)

  const line = annotation.start_line === null ? '' : `:${annotation.start_line}`

  const test = [place === undefined ? undefined : `${place}${line}`, title]
    .filter(part => part !== undefined && part !== '')
    .join(' › ')

  const message = firstLine(annotation.message ?? '')

  // An annotation that names nothing says nothing.
  return test === '' && message === ''
    ? undefined
    : { test: test === '' ? undefined : test, message: message === '' ? undefined : message }
}

/** A failed job's first failed step. */
export const failedStep = (job: GitHubJob) =>
  job.steps?.find(step => step.conclusion !== null && failed.has(step.conclusion))?.name
