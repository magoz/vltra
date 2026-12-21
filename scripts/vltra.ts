#!/usr/bin/env node
import * as NodeRuntime from '@effect/platform-node/NodeRuntime'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Config, Console, Data, Effect, Option, Predicate, Runtime, Schema } from 'effect'
import { Argument, CliConfig, CliError, CliOutput, Command, Flag, GlobalFlag } from 'effect/cli'
import { FetchHttpClient, HttpBody, HttpClient } from 'effect/http'
import { boardRow, buildAgentsList, fromSnapshot, type BoardRow } from '../src/domain/Board.ts'
import { Branch } from '../src/domain/Branch.ts'
import { LaunchInput } from '../src/domain/LaunchRpcs.ts'
import { MergesStatus } from '../src/domain/Merges.ts'
import { isSnoozed, isStuck, isWaiting } from '../src/domain/SessionState.ts'
import {
  ApiFailure,
  BranchSuggestion,
  HandledResult,
  HostSummary,
  type Launch,
  LauncherList,
  LaunchStarted,
  ReopenResult,
  SessionSummary,
  UsageSummary,
  VltraSnapshot
} from '../src/domain/Vltra.ts'

class Failure extends Data.TaggedError('Failure')<{
  readonly message: string
  readonly code: 1 | 2 | 3
}> {
  override get [Runtime.errorExitCode]() {
    return this.code
  }
}

const invalid = (message: string) => new Failure({ code: 2, message })

const failed = (message: string) => new Failure({ code: 1, message })

const short = (text: string, limit = 180) =>
  text.length <= limit ? text : `${text.slice(0, limit)}…`

const port = Config.Port('VLTRA_PORT').pipe(Config.withDefault(3940))

type PostBody = Record<string, never> | LaunchInput | Pick<LaunchInput, 'task'>

// Even a failed read of the response can mean a worktree is already being provisioned.
// Bound each call (at most three per command) and never replay a write.
const request = Effect.fn('vltra.request')(function* <A>(
  path: string,
  schema: Schema.Decoder<A>,
  body?: PostBody
) {
  const number = yield* port.pipe(Effect.mapError(() => invalid('Invalid VLTRA_PORT')))
  const origin = `http://127.0.0.1:${number}`
  const url = `${origin}/api/vltra${path}`
  const write = body !== undefined && path !== '/launcher/branch'

  const uncertain = (message: string) =>
    write
      ? new Failure({
          code: 3,
          message: `Outcome unknown. Check state before retrying. ${message}`
        })
      : failed(message)

  const send =
    body === undefined
      ? HttpClient.get(url)
      : HttpClient.post(url, {
          headers: { origin },
          body: HttpBody.text(JSON.stringify(body), 'application/json')
        })

  return yield* Effect.gen(function* () {
    const response = yield* send.pipe(Effect.mapError(() => uncertain('Cannot reach Vltra')))

    const value = yield* response.json.pipe(
      Effect.mapError(() => uncertain('Invalid JSON response'))
    )

    if (response.status !== 200) {
      const error = Schema.decodeUnknownOption(ApiFailure)(value)
      const message = `${response.status}: ${Option.isSome(error) ? short(error.value.error) : 'Request failed'}`

      return yield* response.status >= 500 ? uncertain(message) : failed(message)
    }

    return yield* Schema.decodeUnknownEffect(schema)(value).pipe(
      Effect.mapError(() => uncertain('Invalid Vltra response'))
    )
  }).pipe(
    Effect.timeoutOrElse({
      duration: '15 seconds',
      orElse: () => Effect.fail(uncertain('Vltra timed out'))
    })
  )
})

const print = <A>(value: A) => {
  const output = JSON.stringify(value)

  return Buffer.byteLength(output) >= 16_384
    ? Effect.fail(failed('Result exceeds output limit'))
    : Console.log(output)
}

// Leave space for metadata and the newline under the SSH transport's 16 KiB stream cap.
const page = <A>(
  items: ReadonlyArray<A>,
  offset: number,
  metadata: {
    connection?: string
    at?: number
    slots?: MergesStatus['slots']
    unreadable?: number | undefined
  } = {}
) => {
  const rows: Array<A> = []
  let bytes = 0

  for (const item of items.slice(offset, offset + 30)) {
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1

    if (bytes > 14_000) break
    rows.push(item)
  }

  if (!rows.length && offset < items.length) return Effect.fail(failed('Item exceeds output limit'))
  const next = offset + rows.length

  return print({
    ...metadata,
    items: rows,
    total: items.length,
    nextOffset: next < items.length ? next : undefined
  })
}

const offset = Flag.Int('offset').pipe(
  Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  Flag.withDescription('Continue from nextOffset'),
  Flag.withDefault(0)
)

const session = Argument.String('session').pipe(
  Argument.withSchema(
    Schema.String.check(Schema.isPattern(/^ses_[a-zA-Z0-9_-]+$/), Schema.isMaxLength(200))
  ),
  Argument.withDescription('Full root session ID from list')
)

const snapshot = request('', VltraSnapshot)

const status = Command.make('status', {}, () =>
  Effect.gen(function* () {
    const { connection, counts, generatedAt, launches } = yield* snapshot
    yield* print({
      connection: connection.status,
      generatedAt,
      counts,
      needsMe: counts.blocked + counts.finished,
      launches: launches.length
    })
  })
).pipe(Command.withDescription('Connection and session counts'))

const sessionInfo = ({ row, project, worktree }: BoardRow, now: number) => ({
  id: row.id,
  project,
  worktree,
  title: short(row.title ?? ''),
  state: isSnoozed(row, now) ? 'snoozed' : row.state,
  activeAt: row.activeAt,
  outcome: row.state === 'finished' || row.state === 'handled' ? row.outcome : undefined,
  stuck: isStuck(row, now) || undefined,
  waiting: isWaiting(row) || undefined,
  activity: row.activity?.tool ?? row.activity?.kind,
  pending: row.state === 'blocked' ? row.pending : undefined
})

const list = Command.make(
  'list',
  {
    needs: Flag.Boolean('needs-me').pipe(Flag.withDefault(false)),
    working: Flag.Boolean('working').pipe(Flag.withDefault(false)),
    snoozed: Flag.Boolean('snoozed').pipe(Flag.withDefault(false)),
    done: Flag.Boolean('done').pipe(
      Flag.withDescription('Handled in the last 24h'),
      Flag.withDefault(false)
    ),
    offset
  },
  ({ needs, working, snoozed, done, offset }) =>
    Effect.gen(function* () {
      if ([needs, working, snoozed, done].filter(Boolean).length > 1)
        return yield* invalid('Choose one list filter')
      const data = yield* snapshot

      const { needsYou, sections } = buildAgentsList(
        fromSnapshot(data),
        data.generatedAt,
        undefined
      )

      const rows = needs
        ? needsYou
        : working
          ? sections.working
          : snoozed
            ? sections.snoozed
            : done
              ? sections.handled
              : [...needsYou, ...sections.working]

      yield* page(
        rows.map(row => sessionInfo(row, data.generatedAt)),
        offset,
        { connection: data.connection.status }
      )
    })
).pipe(Command.withDescription('Sessions needing attention and working, or one section'))

const show = Command.make('show', { session }, ({ session }) =>
  Effect.gen(function* () {
    const data = yield* snapshot
    const live = fromSnapshot(data)
    const row = live.rows.get(session)

    if (!row) return yield* failed('Root session not found')
    const family = [row, ...row.children]

    const summary =
      row.idle !== undefined && (row.state === 'finished' || row.state === 'handled')
        ? yield* request(`/sessions/${session}/summary?idle=${row.idle}`, SessionSummary)
        : undefined

    yield* print({
      connection: data.connection.status,
      ...sessionInfo(boardRow(live, row), data.generatedAt),
      directory: row.directory,
      model: row.model,
      snoozedUntil: row.snoozedUntil,
      questions: family
        .flatMap(item =>
          item.forms.map(form => ({
            title: short(form.title),
            fields: form.fields
              .slice(0, 4)
              .map(field => short(field.title ?? field.description ?? field.key, 80))
          }))
        )
        .slice(0, 8),
      permissions: family
        .flatMap(item => item.permissions.map(permission => short(permission.action)))
        .slice(0, 8),
      answer: summary?.answer && short(summary.answer, 2400),
      changes: summary?.changes
    })
  })
).pipe(Command.withDescription('Session details, pending asks or latest answer excerpt'))

const done = Command.make('done', { session }, ({ session }) =>
  request(`/sessions/${session}/handled`, HandledResult, {}).pipe(Effect.flatMap(print))
).pipe(Command.withDescription('Mark the latest run handled'))

const reopen = Command.make('reopen', { session }, ({ session }) =>
  request(`/sessions/${session}/reopen`, ReopenResult, {}).pipe(Effect.flatMap(print))
).pipe(Command.withDescription('Remove the handled marker'))

const repositories = request('/launcher', LauncherList).pipe(
  Effect.map(({ entries }) =>
    entries
      .filter(entry => entry.kind === 'repo')
      .map(({ name, directory }) => ({ name, directory }))
  )
)

const repos = Command.make('repos', { offset }, ({ offset }) =>
  repositories.pipe(Effect.flatMap(items => page(items, offset)))
).pipe(Command.withDescription('Repositories available for launch'))

const launch = Command.make(
  'launch',
  {
    repo: Argument.String('repo').pipe(
      Argument.withDescription('Exact name or absolute primary checkout path')
    ),
    task: Argument.String('task').pipe(Argument.withSchema(LaunchInput.fields.task)),
    branch: Flag.String('branch').pipe(
      Flag.withSchema(Branch),
      Flag.withDescription('type/short-name; suggested if omitted'),
      Flag.optional
    )
  },
  ({ repo, task, branch }) =>
    Effect.gen(function* () {
      const entries = yield* repositories

      const matches = entries.filter(entry =>
        repo.startsWith('/') ? entry.directory === repo : entry.name === repo
      )

      const [match] = matches

      if (!match) return yield* invalid('Unknown repo. See vltra repos')

      if (matches.length > 1) return yield* invalid('Ambiguous repo. Use its absolute path')

      const name = Option.isSome(branch)
        ? branch.value
        : (yield* request('/launcher/branch', BranchSuggestion, { task })).branch

      const result = yield* request('/launches', LaunchStarted, {
        repoDir: match.directory,
        branch: name,
        task
      })

      yield* print({ ...result, repo: match.name, branch: name })
    })
).pipe(Command.withDescription('Start an agent in a new worktree and return its launch ID'))

const launchInfo = (launch: Launch) => ({
  launchID: launch.id,
  repo: launch.repoName,
  branch: launch.branch,
  status: launch.status,
  startedAt: launch.startedAt,
  sessionID: launch.sessionID,
  error: launch.error && short(launch.error),
  preserved: launch.preserved && short(launch.preserved)
})

const launches = Command.make(
  'launches',
  {
    id: Argument.String('launch-id').pipe(Argument.optional),
    offset
  },
  ({ id, offset }) =>
    Effect.gen(function* () {
      const { launches } = yield* snapshot

      if (Option.isNone(id)) return yield* page(launches.toReversed().map(launchInfo), offset)
      const entry = launches.find(item => item.id === id.value)

      if (!entry) return yield* failed('Launch not found or expired. Check vltra list')
      yield* print(launchInfo(entry))
    })
).pipe(Command.withDescription('Look up a launch or list recent launches'))

const host = Command.make('host', {}, () =>
  request('/host', HostSummary).pipe(Effect.flatMap(print))
).pipe(Command.withDescription('CPU load, memory and disk usage'))

const usage = Command.make('usage', {}, () =>
  Effect.gen(function* () {
    const { pools } = yield* request('/usage', UsageSummary)
    yield* print({
      pools: pools.map(({ name, reading, resetAt, stale, loggedOutAccounts }) => ({
        name,
        reading,
        resetAt,
        stale,
        loggedOut: loggedOutAccounts.length
      }))
    })
  })
).pipe(Command.withDescription('Remaining subscription quotas by provider'))

const merges = Command.make('merges', { offset }, ({ offset }) =>
  Effect.gen(function* () {
    const { at, slots, items, unreadable } = yield* request('/merges', MergesStatus)
    yield* page(
      items.map(({ key, title, state, since, failure }) => ({
        key,
        title: title && short(title),
        state,
        since,
        failure: failure && short(failure)
      })),
      offset,
      { at, slots, unreadable }
    )
  })
).pipe(Command.withDescription('Merge queue and test runs'))

const vltra = Command.make('vltra').pipe(
  Command.withDescription(
    'Control local Vltra. JSON output; exit 1 failed, 2 invalid input, 3 write outcome unknown.'
  ),
  Command.withSubcommands([
    status,
    list,
    show,
    done,
    reopen,
    repos,
    launch,
    launches,
    usage,
    host,
    merges
  ])
)

const program = Command.run(vltra, { version: '0.0.1' }).pipe(
  Effect.provide(CliConfig.layer({ builtIns: [GlobalFlag.Help, GlobalFlag.Version] })),
  Effect.provide(
    CliOutput.layerPresenter({
      present: event =>
        Predicate.isTagged(event, 'InvalidInvocation')
          ? Effect.void
          : CliOutput.defaultPresenter.present(event)
    })
  ),
  Effect.provide(NodeServices.layer),
  Effect.provide(FetchHttpClient.layer),
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: 'error' }),
  Effect.mapError(error => {
    if (!CliError.isCliError(error)) return error

    if (!(error instanceof CliError.ShowHelp)) return invalid(error.message)

    return error.errors.length ? invalid(error.errors.map(e => e.message).join('; ')) : error
  }),
  Effect.tapErrorTag('Failure', error =>
    Console.error(JSON.stringify({ error: short(error.message, 500) }))
  )
)

NodeRuntime.runMain(program, { disableErrorReporting: true })
