import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'
import { answerKey, backoffEnd, lastPoll, makeCiFiles } from '@/lib/services/ci-files/live-layer'

const base = mkdtempSync(path.join(tmpdir(), 'vltra-ci-files-'))

const runnerDir = path.join(base, 'opt')

const runtimeDir = path.join(base, 'run')

const gateDir = path.join(base, 'tm')

const proc = path.join(base, 'proc')

afterAll(() => rmSync(base, { recursive: true, force: true }))

const files = makeCiFiles({ runnerDir, runtimeDir, gateDir, proc })

const listPath =
  'repos/magoz/o-o/actions/runs?status=queued&per_page=100&exclude_pull_requests=true'

describe('CiFiles', () => {
  it("keys an answer as the minter does (sha256sum's first 32 hex digits)", () => {
    const shell = execFileSync('sh', [
      '-c',
      'printf "%s" "$1" | sha256sum | cut -c1-32',
      '-',
      listPath
    ])

    expect(answerKey(listPath)).toBe(shell.toString().trim())
  })

  it("finds the minter's last poll in its call log", () => {
    expect(lastPoll('1796724500 poll poll\n1796724501 304 runs-list\n1796724502 200 jobs\n')).toBe(
      1_796_724_500_000
    )
    expect(lastPoll('1796724501 304 runs-list\n')).toBeUndefined()
  })

  it("reads the minter's backoff: until when, in epoch ms", () => {
    expect(backoffEnd('1796724600 120\n')).toBe(1_796_724_600_000)
    expect(backoffEnd('nonsense')).toBeUndefined()
  })

  it.effect('answers nothing where no minter runs, no queue without its folder', () =>
    Effect.gen(function* () {
      expect(yield* files.minter).toEqual(Option.none())
      expect(yield* files.gateStatuses).toEqual(Option.none())
      expect(yield* files.answer(listPath)).toEqual(Option.none())
      expect(yield* files.command(123)).toEqual(Option.none())
    })
  )

  it.effect("reads the minter's state, its kept answers, the gate's files and a command", () =>
    Effect.gen(function* () {
      mkdirSync(runnerDir, { recursive: true })
      mkdirSync(path.join(runtimeDir, 'etag'), { recursive: true })
      mkdirSync(gateDir, { recursive: true })
      mkdirSync(path.join(proc, '42'), { recursive: true })
      writeFileSync(path.join(runnerDir, 'config.env'), 'CI_SLOTS=16\n')
      writeFileSync(path.join(runtimeDir, 'admitted.json'), '[]\n')
      writeFileSync(path.join(runtimeDir, 'full-runs'), '2\n')
      writeFileSync(
        path.join(runtimeDir, 'api.log'),
        `${'1796724000 304 jobs\n'.repeat(2000)}1796724500 poll poll\n1796724501 304 runs-list\n`
      )
      writeFileSync(path.join(runtimeDir, 'etag', `${answerKey(listPath)}.body`), '{"x":1}')
      writeFileSync(path.join(runtimeDir, 'etag', `${answerKey(listPath)}.etag`), 'W/"e1"\n')
      writeFileSync(path.join(runtimeDir, 'backoff'), '1796724600 60\n')
      writeFileSync(path.join(gateDir, 'pr-820.json'), '{"pr":820}')
      // A status file on its way in, and anything else there, are not read.
      writeFileSync(path.join(gateDir, '.pr-821.json.77'), '{"pr":821}')
      writeFileSync(path.join(gateDir, 'notes.txt'), 'x')
      writeFileSync(path.join(proc, '42', 'cmdline'), ['bash', './tm.sh', '820', ''].join('\0'))

      expect(yield* files.minter).toEqual(
        Option.some({
          config: 'CI_SLOTS=16\n',
          admitted: '[]\n',
          skipped: '[]',
          fullRuns: '2\n',
          polledAt: 1_796_724_500_000,
          backoffUntil: 1_796_724_600_000
        })
      )
      expect(yield* files.answer(listPath)).toEqual(
        Option.some({ body: '{"x":1}', etag: 'W/"e1"' })
      )
      expect(yield* files.gateStatuses).toEqual(Option.some(['{"pr":820}']))
      expect(yield* files.command(42)).toEqual(Option.some('bash ./tm.sh 820'))
      expect(yield* files.command(-1)).toEqual(Option.none())
    })
  )
})
