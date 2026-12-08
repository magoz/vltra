import { createHash } from 'node:crypto'
import { open, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { Config, Effect, Layer, Option } from 'effect'
import { CiFiles } from '@/lib/services/ci-files/service'
import type { CiFilesOperations } from '@/lib/services/ci-files/service'

// The minter's files (box repo `ci-runner/bin/ci-runner-mint`): `/opt/ci-runner/config.env` and its
// runtime directory (`$XDG_RUNTIME_DIR/ci-runner`: `admitted.json`, `skipped.json`, `full-runs`,
// `api.log`, `etag/<key>.body`); the merge gate's status files (`~/.cache/tm/pr-<N>.json`). Only
// these are read: never the spool (`/var/lib/ci-runner`, one-use runner configs) or a token.

export type CiFilesOptions = {
  /** The minter's install (`config.env`). */
  readonly runnerDir: string
  /** The minter's runtime directory. */
  readonly runtimeDir: string
  /** The merge gate's status directory. */
  readonly gateDir: string
  /** `/proc`; tests point it at a sample tree. */
  readonly proc: string
}

/** The end of `api.log` read for its last poll (a poll writes ~25 lines of ~25 bytes). */
const logTail = 16 * 1024

/** Any failure (a missing file, a permission) is `fallback`. */
const read = <A>(attempt: () => Promise<A>, fallback: A) =>
  Effect.promise(() => attempt().catch(() => fallback))

const text = (file: string) => read(() => readFile(file, 'utf8'), undefined)

/** The last `size` bytes of a file. */
const tail = (file: string, size: number) =>
  read(
    () =>
      open(file, 'r').then(handle =>
        handle
          .stat()
          .then(({ size: length }) => {
            const start = Math.max(0, length - size)
            const buffer = Buffer.alloc(length - start)

            return handle.read(buffer, 0, buffer.length, start).then(() => buffer.toString('utf8'))
          })
          .finally(() => handle.close())
      ),
    undefined
  )

/** `api.log`'s lines are `<unix s> <status> <kind>`; a poll writes `<unix s> poll poll`. */
export const lastPoll = (log: string) => {
  const polls = log
    .split('\n')
    .map(line => /^(\d+) poll poll$/.exec(line.trim())?.[1])
    .filter(seconds => seconds !== undefined)

  const last = polls.at(-1)

  return last === undefined ? undefined : Number(last) * 1000
}

/** `backoff`: `<until, unix s> <delay s>`; its end in epoch ms. */
export const backoffEnd = (text: string) => {
  const until = Number(text.trim().split(/\s+/)[0])

  return Number.isFinite(until) && until > 0 ? until * 1000 : undefined
}

/** The minter's cache key for an API path: its SHA-256, the first 32 hex digits. */
export const answerKey = (apiPath: string) =>
  createHash('sha256').update(apiPath).digest('hex').slice(0, 32)

/** Status files are `pr-<N>.json`; the gate writes a temporary name first, then renames. */
const isStatusFile = (name: string) => /^pr-\d+\.json$/.test(name)

export const makeCiFiles = (options: CiFilesOptions): CiFilesOperations => {
  const runtime = (name: string) => path.join(options.runtimeDir, name)

  const minter = Effect.gen(function* () {
    const config = yield* text(path.join(options.runnerDir, 'config.env'))
    const admitted = yield* text(runtime('admitted.json'))

    // Without its config or its state it does not run here.
    if (config === undefined || admitted === undefined) return Option.none()

    const log = yield* tail(runtime('api.log'), logTail)
    const backoff = yield* text(runtime('backoff'))

    return Option.some({
      config,
      admitted,
      skipped: (yield* text(runtime('skipped.json'))) ?? '[]',
      fullRuns: yield* text(runtime('full-runs')),
      polledAt: log === undefined ? undefined : lastPoll(log),
      backoffUntil: backoff === undefined ? undefined : backoffEnd(backoff)
    })
  })

  const answer = (apiPath: string) =>
    Effect.gen(function* () {
      const file = path.join(options.runtimeDir, 'etag', answerKey(apiPath))
      const body = yield* text(`${file}.body`)

      if (body === undefined) return Option.none()

      const etag = (yield* text(`${file}.etag`))?.trim()

      return Option.some({ body, etag: etag === '' ? undefined : etag })
    })

  const gateStatuses = Effect.gen(function* () {
    const names = yield* read(() => readdir(options.gateDir), undefined)

    if (names === undefined) return Option.none()

    const texts = yield* Effect.forEach(
      names.filter(isStatusFile).toSorted(),
      name => text(path.join(options.gateDir, name)),
      { concurrency: 8 }
    )

    return Option.some(texts.filter(entry => entry !== undefined))
  })

  const command = (pid: number) =>
    Number.isInteger(pid) && pid > 0
      ? Effect.map(text(path.join(options.proc, String(pid), 'cmdline')), cmdline =>
          cmdline === undefined || cmdline === ''
            ? Option.none()
            : Option.some(cmdline.split('\0').join(' ').trim())
        )
      : Effect.succeed(Option.none())

  return { minter, answer, gateStatuses, command }
}

const Home = Config.String('HOME').pipe(Config.withDefault(homedir()))

/** This process's runtime directory when `XDG_RUNTIME_DIR` is unset (systemd's). */
const defaultRuntimeHome = () => `/run/user/${process.getuid?.() ?? 0}`

/**
 * The live files: `VLTRA_CI_RUNNER_DIR` (`/opt/ci-runner`), `VLTRA_CI_MINT_RUNTIME`
 * (`$XDG_RUNTIME_DIR/ci-runner`, else `/run/user/<uid>/ci-runner`), `VLTRA_TM_STATUS_DIR`
 * (`$XDG_CACHE_HOME/tm`, else `~/.cache/tm`).
 */
export const CiFilesLive = Layer.effect(
  CiFiles,
  Effect.gen(function* () {
    const runnerDir = yield* Config.String('VLTRA_CI_RUNNER_DIR').pipe(
      Config.withDefault('/opt/ci-runner')
    )

    const runtimeHome = yield* Config.option(Config.String('XDG_RUNTIME_DIR'))

    const runtimeDir = yield* Config.String('VLTRA_CI_MINT_RUNTIME').pipe(
      Config.withDefault(path.join(Option.getOrElse(runtimeHome, defaultRuntimeHome), 'ci-runner'))
    )

    const cacheHome = yield* Config.option(Config.String('XDG_CACHE_HOME'))
    const home = yield* Home

    const gateDir = yield* Config.String('VLTRA_TM_STATUS_DIR').pipe(
      Config.withDefault(
        path.join(
          Option.getOrElse(cacheHome, () => path.join(home, '.cache')),
          'tm'
        )
      )
    )

    return CiFiles.of(makeCiFiles({ runnerDir, runtimeDir, gateDir, proc: '/proc' }))
  }).pipe(Effect.orDie)
)
