import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import * as NodePath from '@effect/platform-node/NodePath'
import { afterAll, describe, expect, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { makeWorktrees } from '@/lib/services/worktrees/live-layer'
import type { WorktreesOptions } from '@/lib/services/worktrees/live-layer'
import { managerReason, withoutPaneEnv } from '@/lib/services/worktrees/manage'
import { Worktrees } from '@/lib/services/worktrees/service'

const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'vltra-worktrees-')))

const bin = path.join(base, 'bin')

const log = path.join(base, 'worktree-manage.log')

const primary = path.join(base, 'repo')

const directory = path.join(base, 'repo-feat-x')

const token = 'a'.repeat(64)

// The fake `worktree-manage` logs each call (its directory, how many HERDR_* variables it got, its
// argv) and answers as `WM_FAKE` says: a plan and a retirement by default.
mkdirSync(bin)

mkdirSync(primary)

writeFileSync(
  path.join(bin, 'worktree-manage'),
  `#!/bin/sh
echo "$(pwd) herdr=$(env | grep -c '^HERDR_') $*" >> ${JSON.stringify(log)}
case "$1:$WM_FAKE" in
  plan-checkout:dirty) echo 'worktree-manage: Checkout dirty or unavailable' >&2; exit 2 ;;
  plan-checkout:noisy) echo 'fatal: see https://example.com/secret?token=1' >&2; exit 1 ;;
  plan-checkout:elsewhere) echo '{"path":"/somewhere/else","releases":[],"token":"${token}"}' ;;
  plan-checkout:slow) sleep 5 ;;
  plan-checkout:*) echo "{\\"path\\":\\"$6\\",\\"releases\\":[\\"default\\"],\\"token\\":\\"${token}\\"}" ;;
  retire-checkout:stops) echo 'worktree-manage: Release identity mismatch; inspect receipt' >&2; exit 2 ;;
  retire-checkout:*) echo "{\\"status\\":\\"retired\\",\\"path\\":\\"$6\\",\\"released\\":[\\"default\\"],\\"branch\\":\\"kept\\",\\"receipt\\":\\"/r\\"}" ;;
  *) exit 2 ;;
esac
`
)

chmodSync(path.join(bin, 'worktree-manage'), 0o755)

afterAll(() => rmSync(base, { recursive: true, force: true }))

const worktreesLayer = (fake: string, options: WorktreesOptions = {}) =>
  Layer.effect(
    Worktrees,
    makeWorktrees({
      // Herdr's pane identity, as Vltra may inherit it: worktree-manage must never see it.
      env: {
        PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        HERDR_ENV: '1',
        HERDR_PANE_ID: 'w1:p1',
        WM_FAKE: fake
      },
      ...options
    })
  ).pipe(
    Layer.provide(NodeChildProcessSpawner.layer),
    Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))
  )

const calls = () =>
  readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .filter(line => line !== '')

const retire = (fake: string, options?: WorktreesOptions) =>
  Effect.flatMap(Worktrees, worktrees => worktrees.retireUnmarked({ primary, directory })).pipe(
    Effect.provide(worktreesLayer(fake, options))
  )

describe('WorktreesLive', () => {
  it.live('plans, then retires with the exact token, in the primary, without HERDR_*', () =>
    Effect.gen(function* () {
      writeFileSync(log, '')

      expect(yield* retire('ok')).toEqual({ released: ['default'], branch: 'kept' })
      expect(calls()).toEqual([
        `${primary} herdr=0 plan-checkout --unmarked --cwd ${primary} --path ${directory}`,
        `${primary} herdr=0 retire-checkout --unmarked --cwd ${primary} --path ${directory} --confirm ${directory} --expect-plan ${token}`
      ])
    })
  )

  it.live("a refused plan keeps the checkout and says worktree-manage's reason", () =>
    Effect.gen(function* () {
      writeFileSync(log, '')

      const error = yield* Effect.flip(retire('dirty'))

      expect(error._tag).toBe('WorktreeRetireError')
      expect(error.directory).toBe(directory)
      expect(error.message).toBe('Checkout dirty or unavailable; checkout kept')
      expect(calls()).toHaveLength(1)
    })
  )

  it.live('never repeats raw output, nor retires on a plan for another checkout', () =>
    Effect.gen(function* () {
      writeFileSync(log, '')

      expect((yield* Effect.flip(retire('noisy'))).message).toBe('unknown refusal; checkout kept')
      expect((yield* Effect.flip(retire('elsewhere'))).message).toBe(
        'worktree-manage answered an unknown plan; checkout kept'
      )
      expect(calls().filter(line => line.includes('retire-checkout'))).toEqual([])
    })
  )

  it.live('a retirement that stops points at the receipts', () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(retire('stops'))).message).toBe(
        'Release identity mismatch; inspect receipt; inspect ~/.local/state/worktree-manager receipts before retrying'
      )
    })
  )

  it.live('a plan that outlasts its bound is stopped; nothing is retired', () =>
    Effect.gen(function* () {
      writeFileSync(log, '')

      const error = yield* Effect.flip(retire('slow', { planTimeout: '300 millis' }))

      expect(error.message).toBe('worktree-manage did not answer; nothing was changed')
      expect(calls().filter(line => line.includes('retire-checkout'))).toEqual([])
    })
  )
})

describe('managerReason and withoutPaneEnv', () => {
  it("keeps only worktree-manage's own last line", () => {
    expect(managerReason('progress\nworktree-manage: Checkout dirty or unavailable\n')).toBe(
      'Checkout dirty or unavailable'
    )
    expect(managerReason('worktree-manage: see https://x.test')).toBe('unknown refusal')
    expect(managerReason('')).toBe('unknown refusal')
  })

  it('drops HERDR_* and unset variables', () => {
    expect(
      withoutPaneEnv({ PATH: '/bin', HERDR_ENV: '1', HERDR_SOCKET_PATH: '/s', X: undefined })
    ).toEqual({
      PATH: '/bin'
    })
  })
})
