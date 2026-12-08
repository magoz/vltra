import { Clock, Context, Effect, Layer, Option, Ref, Schema, Semaphore } from 'effect'
import type { CiBox, CiFailure, CiPressure, CiRun, CiSummary, MergeQueue } from '@/domain/Ci'
import {
  annotationsPath,
  boxJobs,
  eventOf,
  failedStep,
  failureCause,
  finishedListPath,
  isFailure,
  isLive,
  jobClass,
  jobListPath,
  parseAnnotations,
  parseJobList,
  parseRun,
  parseRunList,
  parseRunnerList,
  prOf,
  runClass,
  runListPath,
  runnerListPath,
  runningSince,
  runPath,
  runUrl,
  timeOf
} from '@/lib/data/vltra/ci-github'
import type { BoxLabels, GitHubJob, GitHubRun, GitHubRunner } from '@/lib/data/vltra/ci-github'
import { gateStatuses, mergeQueue } from '@/lib/data/vltra/ci-gate'
import { CiFiles } from '@/lib/services/ci-files/service'
import type { MinterState } from '@/lib/services/ci-files/service'
import { remember } from '@/lib/services/github/rest'
import { GitHub } from '@/lib/services/github/service'
import { Host } from '@/lib/services/host/service'
import type { HostReading, Pressure } from '@/lib/services/host/service'

// The box's CI for the header's indicator (`GET /api/vltra/ci`, DESIGN.md "CI"). Box-local first:
// the minter's admission and its kept GitHub answers (it polls every 10-15 s with ETags: Vltra
// asks GitHub nothing for them while it does), `/proc/pressure`, the merge gate's status files.
// GitHub itself only for what the minter never reads, each a conditional request through
// `GitHub.rest` (304s are free; the owner's quota is shared): finished runs (once a minute while
// someone looks), a failed run's jobs and annotations (once per run), a pull request run's number
// (once per run); and, while the minter has not polled for a minute, the lists and the admitted
// runs' jobs it would have read.

/** The minter's settings Vltra reads (`config.env`), with its defaults for the missing. */
export type MinterConfig = {
  readonly repos: ReadonlyArray<string>
  readonly slots: number
  /** `CI_FULL_RUNS`, or what the minter admits now (`full-runs`: one under the memory guard). */
  readonly fullRuns: number
  readonly fastRuns: number
  readonly labels: BoxLabels
  /** Its runners' names start `<prefix>-` (`box-3-1796723928`). */
  readonly prefix: string
}

/** `KEY=value` lines (`'…'` or `"…"` quoted, `#` comments), as the minter's shell sources them. */
export const parseEnv = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text.split('\n').flatMap(line => {
      const match = /^\s*([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line)

      if (match?.[1] === undefined || match[2] === undefined) return []

      const raw = match[2].trim()
      const quoted = /^(['"])(.*?)\1(\s+#.*)?$/.exec(raw)

      return [[match[1], quoted?.[2] ?? raw.replace(/\s+#.*$/, '')] as const]
    })
  )

const count = (value: string | undefined, fallback: number) => {
  const parsed = Number(value?.trim())

  return value !== undefined && Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback
}

/** The minter's config and what it admits now; its own defaults where `config.env` is silent. */
export const minterConfig = (state: Pick<MinterState, 'config' | 'fullRuns'>): MinterConfig => {
  const env = parseEnv(state.config)
  const repos = (env.get('CI_REPOS') ?? env.get('CI_REPO') ?? '').split(/\s+/).filter(Boolean)
  const configured = count(env.get('CI_FULL_RUNS'), 1)

  return {
    repos: repos.filter(repo => /^[\w.-]+\/[\w.-]+$/.test(repo)),
    slots: count(env.get('CI_SLOTS'), 0),
    // The minter writes `full-runs` only while configured past one: a stale file says nothing then.
    fullRuns: configured > 1 ? Math.min(configured, count(state.fullRuns, configured)) : configured,
    fastRuns: count(env.get('CI_FAST_RUNS'), 1),
    labels: {
      full: env.get('CI_DEMAND_LABEL') ?? 'box',
      light: env.get('CI_LIGHT_LABEL') ?? 'box-light'
    },
    prefix: env.get('CI_NAME_PREFIX') ?? 'box'
  }
}

const RunKeys = Schema.Array(Schema.Struct({ repo: Schema.String, id: Schema.Number }))

const decodeRunKeys = Schema.decodeUnknownOption(Schema.fromJsonString(RunKeys))

/** `admitted.json` / `skipped.json`: `[{ repo, id }]`; unreadable as none. */
export const parseRunKeys = (text: string): ReadonlyArray<RunKey> =>
  Option.getOrElse(decodeRunKeys(text), () => [])

export type RunKey = { readonly repo: string; readonly id: number }

const keyOf = (repo: string, id: number) => `${repo}#${id}`

/** A run of the minter's lists with its jobs (none when they were never read). */
export type LiveRun = {
  readonly repo: string
  readonly run: GitHubRun
  readonly jobs: ReadonlyArray<GitHubJob> | undefined
}

/** What a run's row needs beyond GitHub's run: its pull request and a better title. */
export type RunFacts = {
  /** A pull request run's number (the gate's comes from its branch). */
  readonly pr: (repo: string, id: number) => number | undefined
  /** The merge gate's title for a pull request of its repository (the gate run's is `verify`). */
  readonly gateTitle: (repo: string, pr: number) => string | undefined
}

const toCiRun = (
  live: LiveRun,
  jobs: ReadonlyArray<GitHubJob>,
  labels: BoxLabels,
  facts: RunFacts
): CiRun | undefined => {
  const { repo, run } = live
  const runClassOf = runClass(jobs, labels)
  const startedAt = timeOf(run.run_started_at)

  if (runClassOf === undefined || startedAt === undefined) return undefined

  const event = eventOf(run)
  const pr = prOf(run) ?? (event === 'pull_request' ? facts.pr(repo, run.id) : undefined)
  const gateTitle = event === 'gate' && pr !== undefined ? facts.gateTitle(repo, pr) : undefined

  return {
    repo,
    id: run.id,
    url: runUrl(repo, run),
    event,
    branch: run.head_branch ?? '',
    pr,
    title: gateTitle ?? run.display_title,
    class: runClassOf,
    startedAt,
    runningSince: runningSince(jobs, labels),
    jobs: boxJobs(jobs, labels)
  }
}

const byStart = (left: CiRun, right: CiRun) =>
  left.startedAt - right.startedAt || left.id - right.id

/**
 * The admitted runs (`running`, oldest first, each with its jobs on the box) and those waiting:
 * runs with a job for the box still queued or running, neither admitted nor skipped, oldest first
 * (the admission's own order). A run listed twice (it moved between lists) counts once.
 */
export const ciRuns = (
  live: ReadonlyArray<LiveRun>,
  admission: { readonly admitted: ReadonlyArray<RunKey>; readonly skipped: ReadonlyArray<RunKey> },
  labels: BoxLabels,
  facts: RunFacts
) => {
  const admitted = new Set(admission.admitted.map(({ repo, id }) => keyOf(repo, id)))
  const skipped = new Set(admission.skipped.map(({ repo, id }) => keyOf(repo, id)))
  const seen = new Set<string>()
  const running: Array<CiRun> = []
  const waiting: Array<CiRun> = []

  for (const entry of live) {
    const key = keyOf(entry.repo, entry.run.id)

    if (seen.has(key) || entry.jobs === undefined) continue

    seen.add(key)

    const row = toCiRun(entry, entry.jobs, labels, facts)

    if (row === undefined) continue

    if (admitted.has(key)) {
      running.push(row)
    } else if (
      !skipped.has(key) &&
      entry.jobs.some(job => jobClass(job, labels) !== undefined && isLive(job))
    ) {
      waiting.push(row)
    }
  }

  return { running: running.toSorted(byStart), waiting: waiting.toSorted(byStart) }
}

const pressureOf = (pressure: Pressure | undefined): CiPressure | undefined =>
  pressure === undefined
    ? undefined
    : { avg10: pressure.some.avg10, avg60: pressure.some.avg60, avg300: pressure.some.avg300 }

/**
 * The machine's strip: slots running a job (the minter's runners GitHub calls busy, every
 * repository's) out of `CI_SLOTS`, the admitted runs by queue out of their caps, the host's CPU
 * and memory pressure (`some`) and swap in use.
 */
export const ciBox = (
  config: MinterConfig,
  running: ReadonlyArray<CiRun>,
  runners: ReadonlyArray<GitHubRunner>,
  reading: HostReading | undefined
): CiBox => {
  const memory = reading?.memory

  return {
    slots: {
      used: runners.filter(runner => runner.busy && runner.name.startsWith(`${config.prefix}-`))
        .length,
      cap: config.slots
    },
    full: { used: running.filter(run => run.class === 'full').length, cap: config.fullRuns },
    light: { used: running.filter(run => run.class === 'light').length, cap: config.fastRuns },
    cpu: pressureOf(reading?.cpuPressure),
    memory: pressureOf(reading?.memoryPressure),
    swap:
      memory === undefined || memory.swapTotal <= 0
        ? undefined
        : { used: memory.swapTotal - memory.swapFree, total: memory.swapTotal }
  }
}

/** A finished run of one of the minter's repositories. */
export type FinishedRun = { readonly repo: string; readonly run: GitHubRun }

const finishedAt = ({ run }: FinishedRun) => timeOf(run.updated_at) ?? 0

/**
 * The latest finished box run that passed or failed (a cancelled one, superseded by a newer push,
 * says neither), and the latest that failed.
 */
export const latestFinished = (
  finished: ReadonlyArray<FinishedRun>,
  isBox: (entry: FinishedRun) => boolean
) => {
  const decided = finished
    .filter(entry => entry.run.conclusion === 'success' || isFailure(entry.run.conclusion))
    .filter(isBox)
    .toSorted((left, right) => finishedAt(right) - finishedAt(left))

  return {
    failed: decided[0] !== undefined && isFailure(decided[0].run.conclusion),
    failure: decided.find(entry => isFailure(entry.run.conclusion))
  }
}

/** What a failed run's jobs and annotations say (read once per run). */
export type FailureDetail = Pick<CiFailure, 'job' | 'step' | 'test' | 'message'>

/** The failure's row: the run, then its failing job and why, once read. */
export const ciFailure = (
  entry: FinishedRun,
  detail: FailureDetail | undefined,
  facts: RunFacts
): CiFailure => {
  const { repo, run } = entry
  const event = eventOf(run)
  const pr = prOf(run) ?? (event === 'pull_request' ? facts.pr(repo, run.id) : undefined)

  return {
    repo,
    id: run.id,
    url: runUrl(repo, run),
    event,
    branch: run.head_branch ?? '',
    pr,
    title:
      (event === 'gate' && pr !== undefined ? facts.gateTitle(repo, pr) : undefined) ??
      run.display_title,
    at: finishedAt(entry),
    ...detail
  }
}

export type CiOperations = {
  /** The box's CI now; none off the box (no minter). Shared for 10 s by everyone asking. */
  readonly summary: Effect.Effect<Option.Option<CiSummary>>
}

export class Ci extends Context.Service<Ci, CiOperations>()('@vltra/Ci') {}

/** Kept answers older than this (the minter stopped polling) are read from GitHub instead. */
export const minterFresh = 60_000

/** Finished runs are read at most this often (only while someone looks). */
export const finishedEvery = 60_000

/** One summary serves every asker for this long. */
export const summaryEvery = 10_000

const liveStatuses = ['queued', 'pending', 'in_progress'] as const

const parsed = <A>(body: Option.Option<string>, parse: (text: string) => Option.Option<A>) =>
  Option.flatMap(body, parse)

/** A lookup kept per run: its answer, or when to try again after a failed read. */
type Lookup<A> = { readonly value: A } | { readonly retryAt: number }

/**
 * A failure's detail, or when to read it again; a failed annotations read keeps the job it found
 * (`partial`), so the retry asks for the annotations only.
 */
type FailureLookup =
  | { readonly value: FailureDetail }
  | {
      readonly retryAt: number
      readonly partial?: { readonly detail: FailureDetail; readonly job: number | undefined }
    }

const answered = <A>(lookup: Lookup<A> | undefined, now: number) =>
  lookup !== undefined && ('value' in lookup || lookup.retryAt > now)

export const makeCi = Effect.gen(function* () {
  const files = yield* CiFiles
  const github = yield* GitHub
  const host = yield* Host
  const permit = yield* Semaphore.make(1)

  const last = yield* Ref.make<{ readonly at: number; readonly value: Option.Option<CiSummary> }>({
    at: Number.NEGATIVE_INFINITY,
    value: Option.none()
  })

  const finished = yield* Ref.make<{
    readonly at: number
    readonly runs: ReadonlyMap<string, ReadonlyArray<FinishedRun>>
  }>({ at: Number.NEGATIVE_INFINITY, runs: new Map() })

  // Kept per run (the latest `restCacheSize`): its PR number, whether it ran on the box, why it
  // failed, and its jobs as Vltra read them itself (a run the minter has not read yet). A failed
  // read is kept as such until `finishedEvery` later, never retried on every summary.
  const prs = new Map<string, Lookup<number | undefined>>()
  const boxRuns = new Map<string, boolean>()
  const failures = new Map<string, FailureLookup>()
  const ownJobs = new Map<string, { readonly at: number; readonly body: string }>()

  /**
   * One summary's way to GitHub: none while the minter backs off after a rate limit (the quota
   * is shared; `GitHub.rest` keeps Vltra's own backoff), else a conditional read seeded with the
   * minter's ETag for the path, so a first read of an unchanged answer is free too.
   */
  const asker = (state: MinterState, now: number) => {
    const allowed = state.backoffUntil === undefined || state.backoffUntil <= now

    const ask = (apiPath: string) =>
      Effect.gen(function* () {
        if (!allowed) return Option.none<string>()

        const kept = yield* files.answer(apiPath)

        const seed = Option.flatMap(kept, ({ body, etag }) =>
          etag === undefined ? Option.none() : Option.some({ body, etag })
        )

        return yield* github.rest(apiPath, Option.getOrUndefined(seed)).pipe(
          Effect.map(Option.some),
          Effect.catch(() => Effect.succeed(Option.none<string>()))
        )
      })

    return { allowed, ask }
  }

  type Ask = ReturnType<typeof asker>['ask']

  const kept = (apiPath: string) =>
    Effect.map(files.answer(apiPath), answer => Option.map(answer, ({ body }) => body))

  /** The minter's answer while it polls; else GitHub's, the minter's when GitHub has none. */
  const answer = (apiPath: string, fresh: boolean, ask: Ask) =>
    fresh
      ? kept(apiPath)
      : Effect.flatMap(ask(apiPath), read =>
          Option.isSome(read) ? Effect.succeed(read) : kept(apiPath)
        )

  const liveRuns = (
    config: MinterConfig,
    admitted: ReadonlyArray<RunKey>,
    fresh: boolean,
    ask: Ask,
    now: number
  ) =>
    Effect.gen(function* () {
      const isAdmitted = (repo: string, id: number) =>
        admitted.some(key => key.repo === repo && key.id === id)

      // The minter's jobs of a run while it polls (and of a waiting run always: they only place it
      // in the queue); an admitted run's from GitHub once it stopped. A run the minter has not
      // read (queued after its last poll) is read from GitHub, again at most once a minute.
      const jobsOf = (repo: string, run: GitHubRun) =>
        Effect.gen(function* () {
          const path = jobListPath(repo, run.id, run.run_attempt)
          const minters = yield* kept(path)

          if (Option.isSome(minters) && (fresh || !isAdmitted(repo, run.id))) {
            return Option.getOrUndefined(parseJobList(minters.value))
          }

          const key = keyOf(repo, run.id)
          const own = ownJobs.get(key)

          if (Option.isNone(minters) && own !== undefined && now - own.at < finishedEvery) {
            return Option.getOrUndefined(parseJobList(own.body))
          }

          const read = yield* ask(path)

          if (Option.isSome(read)) remember(ownJobs, key, { at: now, body: read.value })

          const body = Option.isSome(read)
            ? read
            : Option.orElse(minters, () => Option.fromUndefinedOr(own?.body))

          return Option.getOrUndefined(parsed(body, parseJobList))
        })

      const perRepo = yield* Effect.forEach(
        config.repos,
        repo =>
          Effect.gen(function* () {
            const lists = yield* Effect.forEach(liveStatuses, status =>
              answer(runListPath(repo, status), fresh, ask)
            )

            const runs = lists.flatMap(body =>
              Option.getOrElse(parsed(body, parseRunList), () => [])
            )

            const listed = new Set(runs.map(run => run.id))

            // An admitted run GitHub's lists left out for a moment: the minter read it alone.
            const missing = yield* Effect.forEach(
              admitted.filter(key => key.repo === repo && !listed.has(key.id)),
              key =>
                Effect.map(answer(runPath(repo, key.id), fresh, ask), body =>
                  Option.toArray(parsed(body, parseRun)).filter(run => run.status !== 'completed')
                )
            )

            return yield* Effect.forEach([...runs, ...missing.flat()], run =>
              Effect.map(jobsOf(repo, run), (jobs): LiveRun => ({ repo, run, jobs }))
            )
          }),
        { concurrency: 2 }
      )

      return perRepo.flat()
    })

  /**
   * The pull request of each pull request run shown: read once (the minter's answer when it kept
   * one); a run with none remembered as such, a failed read tried again a minute later.
   */
  const learnPrs = (shown: ReadonlyArray<CiRun>, ask: Ask, now: number) =>
    Effect.forEach(
      shown.filter(
        row =>
          row.event === 'pull_request' &&
          row.pr === undefined &&
          !answered(prs.get(keyOf(row.repo, row.id)), now)
      ),
      row =>
        Effect.gen(function* () {
          const path = runPath(row.repo, row.id)
          const minters = parsed(yield* kept(path), parseRun)
          const read = Option.isSome(minters) ? minters : parsed(yield* ask(path), parseRun)

          remember(
            prs,
            keyOf(row.repo, row.id),
            Option.match(read, {
              onNone: (): Lookup<number | undefined> => ({ retryAt: now + finishedEvery }),
              onSome: value => ({ value: value.pull_requests?.[0]?.number })
            })
          )
        }),
      { concurrency: 2, discard: true }
    )

  const runners = (config: MinterConfig, fresh: boolean, ask: Ask) =>
    Effect.map(
      Effect.forEach(config.repos, repo => answer(runnerListPath(repo), fresh, ask), {
        concurrency: 2
      }),
      bodies => bodies.flatMap(body => Option.getOrElse(parsed(body, parseRunnerList), () => []))
    )

  /** Whether a finished run ran on the box: seen so live, else the minter's kept jobs of it. */
  const isBoxRun = (config: MinterConfig) => (entry: FinishedRun) =>
    Effect.gen(function* () {
      const key = keyOf(entry.repo, entry.run.id)
      const known = boxRuns.get(key)

      if (known !== undefined) return known

      const jobs = parsed(
        yield* kept(jobListPath(entry.repo, entry.run.id, entry.run.run_attempt)),
        parseJobList
      )

      const box = Option.match(jobs, {
        onNone: () => false,
        onSome: list => runClass(list, config.labels) !== undefined
      })

      remember(boxRuns, key, box)

      return box
    })

  /**
   * Each repository's latest finished runs, at most once a minute (none asked while GitHub may
   * not be); a failed read keeps its last.
   */
  const finishedRuns = (config: MinterConfig, now: number, ask: Ask, allowed: boolean) =>
    Effect.gen(function* () {
      const known = yield* Ref.get(finished)

      if (!allowed || now - known.at < finishedEvery) {
        return Array.from(known.runs.values()).flat()
      }

      const runs = new Map(known.runs)

      yield* Effect.forEach(
        config.repos,
        repo =>
          Effect.map(ask(finishedListPath(repo)), body =>
            Option.map(parsed(body, parseRunList), list =>
              runs.set(
                repo,
                list.map(run => ({ repo, run }))
              )
            )
          ),
        { concurrency: 2, discard: true }
      )

      yield* Ref.set(finished, { at: now, runs })

      return Array.from(runs.values()).flat()
    })

  /**
   * A failed run's failing job and why: read once; a failed read keeps what it has and is tried
   * again a minute later.
   */
  const failureDetail = (config: MinterConfig, entry: FinishedRun, ask: Ask, now: number) =>
    Effect.gen(function* () {
      const key = `${keyOf(entry.repo, entry.run.id)}#${entry.run.run_attempt}`
      const known = failures.get(key)

      if (known !== undefined && 'value' in known) return known.value

      if (known !== undefined && known.retryAt > now) return known.partial?.detail

      // The failing job, once read, is kept: a retry reads only its annotations.
      const found =
        known?.partial ??
        (yield* Effect.map(
          ask(jobListPath(entry.repo, entry.run.id, entry.run.run_attempt)),
          body =>
            Option.map(parsed(body, parseJobList), list => {
              const job = list.find(
                candidate =>
                  jobClass(candidate, config.labels) !== undefined &&
                  isFailure(candidate.conclusion)
              )

              return job === undefined
                ? { detail: {}, job: undefined }
                : { detail: { job: job.name, step: failedStep(job) }, job: job.id }
            })
        ).pipe(Effect.map(Option.getOrUndefined)))

      if (found === undefined) {
        remember(failures, key, { retryAt: now + finishedEvery })

        return undefined
      }

      if (found.job === undefined) {
        remember(failures, key, { value: found.detail })

        return found.detail
      }

      const annotations = parsed(
        yield* ask(annotationsPath(entry.repo, found.job)),
        parseAnnotations
      )

      if (Option.isNone(annotations)) {
        remember(failures, key, { retryAt: now + finishedEvery, partial: found })

        return found.detail
      }

      const detail: FailureDetail = {
        ...found.detail,
        ...failureCause(annotations.value)
      }

      remember(failures, key, { value: detail })

      return detail
    })

  const queue = Effect.gen(function* () {
    const texts = yield* files.gateStatuses

    if (Option.isNone(texts)) return Option.none<MergeQueue>()

    const statuses = gateStatuses(texts.value)
    const alive = new Set<number>()

    for (const status of statuses) {
      const command = yield* files.command(status.pid)

      if (Option.isSome(command) && command.value.includes('tm.sh')) alive.add(status.pid)
    }

    return Option.some(mergeQueue(statuses, pid => alive.has(pid), yield* Clock.currentTimeMillis))
  })

  const compute = Effect.gen(function* () {
    const minter = yield* files.minter

    if (Option.isNone(minter)) return Option.none<CiSummary>()

    const now = yield* Clock.currentTimeMillis
    const state = minter.value
    const config = minterConfig(state)
    const fresh = state.polledAt !== undefined && now - state.polledAt < minterFresh
    const { allowed, ask } = asker(state, now)
    const admitted = parseRunKeys(state.admitted)
    const skipped = parseRunKeys(state.skipped)
    const live = yield* liveRuns(config, admitted, fresh, ask, now)
    const merge = yield* queue

    for (const { repo, run, jobs } of live) {
      if (jobs !== undefined && runClass(jobs, config.labels) !== undefined) {
        remember(boxRuns, keyOf(repo, run.id), true)
      }
    }

    const facts: RunFacts = {
      pr: (repo, id) => {
        const lookup = prs.get(keyOf(repo, id))

        return lookup !== undefined && 'value' in lookup ? lookup.value : undefined
      },
      gateTitle: (repo, pr) =>
        Option.isSome(merge) && merge.value.repo === repo
          ? merge.value.entries.find(entry => entry.pr === pr)?.title
          : undefined
    }

    const admission = { admitted, skipped }
    const shown = ciRuns(live, admission, config.labels, facts)

    yield* learnPrs([...shown.running, ...shown.waiting], ask, now)

    const { running, waiting } = ciRuns(live, admission, config.labels, facts)
    const done = yield* finishedRuns(config, now, ask, allowed)
    const isBox = isBoxRun(config)
    const box = new Set<FinishedRun>()

    for (const entry of done) {
      if (yield* isBox(entry)) box.add(entry)
    }

    const latest = latestFinished(done, entry => box.has(entry))

    const detail =
      latest.failure === undefined
        ? undefined
        : yield* failureDetail(config, latest.failure, ask, now)

    const reading = Option.getOrUndefined(yield* host.reading)

    return Option.some<CiSummary>({
      at: now,
      polledAt: state.polledAt,
      running,
      waiting,
      failed: latest.failed,
      latestFailure:
        latest.failure === undefined ? undefined : ciFailure(latest.failure, detail, facts),
      box: ciBox(config, running, yield* runners(config, fresh, ask), reading),
      mergeQueue: Option.getOrUndefined(merge)
    })
  }).pipe(Effect.withSpan('ci.summary'))

  const summary = permit.withPermits(1)(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const known = yield* Ref.get(last)

      if (now - known.at < summaryEvery) return known.value

      const value = yield* compute

      yield* Ref.set(last, { at: now, value })

      return value
    })
  )

  return Ci.of({ summary })
})

/** Over the box's files, GitHub (`gh`) and the host's `/proc`. */
export const CiLive = Layer.effect(Ci, makeCi)
