import { execFileSync } from 'node:child_process'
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
import { Effect, Layer, Option } from 'effect'
import type { LeftoverBranch } from '@/domain/Vltra'
import { launcherRoots, parseWorktreeList } from '@/lib/services/repos/git'
import { makeRepos } from '@/lib/services/repos/live-layer'
import type { ReposOptions } from '@/lib/services/repos/live-layer'
import { Repos } from '@/lib/services/repos/service'

// Real git repositories with linked worktrees under a private temp directory, and a fake `gh`
// first on PATH. Nothing here touches a real repository or GitHub.

const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'vltra-repos-')))

const root = path.join(base, 'repos')

const bin = path.join(base, 'bin')

const ghLog = path.join(base, 'gh.log')

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync('git', ['-c', 'user.name=Vltra', '-c', 'user.email=vltra@example.com', ...args], {
    cwd,
    stdio: 'pipe',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  }).toString()

const makeRepo = (directory: string) => {
  mkdirSync(directory, { recursive: true })
  git(directory, 'init', '-q', '-b', 'main')
  git(directory, 'commit', '-q', '--allow-empty', '-m', 'init')
}

const addWorktree = (repo: string, directory: string, branch: string | undefined) =>
  branch === undefined
    ? git(repo, 'worktree', 'add', '-q', '--detach', directory)
    : git(repo, 'worktree', 'add', '-q', '-b', branch, directory)

const writeMarker = (worktree: string, branch: string) => {
  const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir').trim()

  writeFileSync(
    path.join(gitDir, 'dotfiles-worktree'),
    JSON.stringify({ strategy: 'dotfiles', branch, createdAt: '2026-10-03T00:00:00.000Z' })
  )
}

const alpha = path.join(root, 'alpha')

const beta = path.join(root, 'beta')

const owned = path.join(root, 'alpha-feat-x')

const plain = path.join(base, 'elsewhere', 'alpha-fix-y')

const stale = path.join(base, 'elsewhere', 'alpha-stale')

const detached = path.join(base, 'elsewhere', 'alpha-detached')

const solo = path.join(base, 'solo')

const extra = path.join(base, 'extra')

const notes = path.join(base, 'notes')

/** Repositories, worktrees (two ownership markers) and the fake `gh`, created once. */
const createFixture = () => {
  makeRepo(alpha)
  makeRepo(beta)
  makeRepo(path.join(root, '.hidden'))
  makeRepo(solo)
  makeRepo(extra)
  mkdirSync(path.join(root, 'notes'))
  writeFileSync(path.join(root, 'README'), 'not a folder')
  mkdirSync(path.join(notes, 'drafts'), { recursive: true })
  writeFileSync(path.join(base, 'file-root'), 'not a folder')
  addWorktree(alpha, owned, 'feat/x')
  addWorktree(alpha, plain, 'fix/y')
  addWorktree(alpha, stale, 'feat/stale')
  addWorktree(alpha, detached, undefined)
  writeMarker(owned, 'feat/x')
  writeMarker(stale, 'feat/renamed')

  // The fake `gh` logs every call and answers per `--head` branch; the PR heads list (no
  // `--head`) is `pr-heads.json` in the repository's parent folder, else a failure.
  mkdirSync(bin)
  writeFileSync(
    path.join(bin, 'gh'),
    `#!/bin/sh
echo "$PWD $*" >> ${JSON.stringify(ghLog)}
case "$*" in
  *headRefName*) cat "$PWD/../pr-heads.json" || exit 1; exit 0 ;;
esac
branch=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--head" ]; then branch="$2"; fi
  shift
done
case "$branch" in
  feat/x) echo '[{"number":12,"state":"MERGED","url":"https://github.com/o/alpha/pull/12","closingIssuesReferences":[{"id":"I_1","number":9,"url":"https://github.com/o/alpha/issues/9","repository":{"name":"alpha"}}]}]' ;;
  fix/y) echo '[]' ;;
  slow/z) sleep 1; echo '[{"number":7,"state":"OPEN","url":"https://github.com/o/alpha/pull/7"}]' ;;
  *) echo 'HTTP 502' >&2; exit 1 ;;
esac
`
  )
  chmodSync(path.join(bin, 'gh'), 0o755)
}

createFixture()

afterAll(() => rmSync(base, { recursive: true, force: true }))

const options: ReposOptions = {
  roots: [root, solo, path.join(base, 'missing'), owned],
  env: { PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}` },
  prWait: '3 seconds'
}

const reposLayer = (overrides: Partial<ReposOptions> = {}) =>
  Layer.effect(Repos, makeRepos({ ...options, ...overrides })).pipe(
    Layer.provide(NodeChildProcessSpawner.layer),
    Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))
  )

const ghCalls = () => readFileSync(ghLog, 'utf8').trim().split('\n').length

describe('ReposLive', () => {
  it.live('lists the repositories under the roots with their linked worktrees and owners', () =>
    Effect.gen(function* () {
      const repos = yield* Effect.flatMap(Repos, service =>
        service.list([extra, path.join(base, 'nowhere'), 'relative/path', alpha])
      )

      // Children of a folder root, a repository root, extras; never linked worktrees on their own
      // (`alpha-feat-x` in the root), hidden folders, non-repositories or missing roots.
      expect(repos.map(repo => repo.name)).toEqual(['alpha', 'beta', 'solo', 'extra'])

      const [first] = repos

      expect(first?.directory).toBe(alpha)
      // The primary checkout's branch (the phone launcher's `main`).
      expect(first?.branch).toBe('main')
      // By directory.
      expect(first?.worktrees).toEqual([
        { directory: detached, branch: undefined, owner: 'other' },
        { directory: plain, branch: 'fix/y', owner: 'other' },
        // The marker names another branch: not owned.
        { directory: stale, branch: 'feat/stale', owner: 'other' },
        { directory: owned, branch: 'feat/x', owner: 'dotfiles' }
      ])
      expect(repos[1]?.worktrees).toEqual([])
    }).pipe(Effect.provide(reposLayer()))
  )

  it.live('finds the roots that are plain folders', () =>
    Effect.gen(function* () {
      // Not the folder of repositories, the repository or the worktree roots, a missing root or
      // a file; a plain folder once, however often it is listed.
      expect(yield* Effect.flatMap(Repos, service => service.folders)).toEqual([notes])
    }).pipe(
      Effect.provide(
        reposLayer({
          roots: [
            root,
            solo,
            owned,
            path.join(base, 'missing'),
            path.join(base, 'file-root'),
            notes,
            `${notes}/`
          ]
        })
      )
    )
  )

  it.live('inspects one checkout', () =>
    Effect.gen(function* () {
      const repos = yield* Repos

      expect(yield* repos.inspect(owned)).toEqual(
        Option.some({
          directory: owned,
          primary: alpha,
          linked: true,
          branch: 'feat/x',
          owner: 'dotfiles'
        })
      )
      expect(yield* repos.inspect(plain)).toEqual(
        Option.some({
          directory: plain,
          primary: alpha,
          linked: true,
          branch: 'fix/y',
          owner: 'other'
        })
      )
      expect(yield* repos.inspect(alpha)).toEqual(
        Option.some({
          directory: alpha,
          primary: alpha,
          linked: false,
          branch: 'main',
          owner: 'other'
        })
      )
      expect(Option.map(yield* repos.inspect(detached), info => info.branch)).toEqual(
        Option.some(undefined)
      )

      // Not a checkout's top level, not a repository, gone, relative.
      for (const directory of [
        path.join(root, 'notes'),
        path.join(base, 'nowhere'),
        'alpha',
        path.join(alpha, '.git')
      ]) {
        expect(yield* repos.inspect(directory)).toEqual(Option.none())
      }
    }).pipe(Effect.provide(reposLayer()))
  )

  it.live('looks up pull requests with gh, cached; failures are unknown, no PR is none', () =>
    Effect.gen(function* () {
      const repos = yield* Repos

      writeFileSync(ghLog, '')

      expect(yield* repos.pullRequest({ repo: alpha, branch: 'feat/x' })).toEqual({
        state: 'merged',
        number: 12,
        url: 'https://github.com/o/alpha/pull/12',
        issues: [{ number: 9, url: 'https://github.com/o/alpha/issues/9' }]
      })
      expect(yield* repos.pullRequest({ repo: alpha, branch: 'fix/y' })).toEqual({ state: 'none' })
      expect(yield* repos.pullRequest({ repo: alpha, branch: 'feat/broken' })).toEqual({
        state: 'unknown'
      })

      // Run in the repository, exactly as specified.
      expect(readFileSync(ghLog, 'utf8').split('\n')[0]).toBe(
        `${alpha} pr list --head feat/x --state all --json number,state,url,closingIssuesReferences --limit 1`
      )

      const calls = ghCalls()

      yield* repos.pullRequest({ repo: alpha, branch: 'feat/x' })
      yield* repos.pullRequest({ repo: alpha, branch: 'feat/broken' })
      expect(ghCalls()).toBe(calls)
    }).pipe(Effect.provide(reposLayer()))
  )

  it.live('answers unknown while a lookup is slow, and caches its answer once it lands', () =>
    Effect.gen(function* () {
      const repos = yield* Repos

      expect(yield* repos.pullRequest({ repo: alpha, branch: 'slow/z' })).toEqual({
        state: 'unknown'
      })

      yield* Effect.sleep('1500 millis')

      expect(yield* repos.pullRequest({ repo: alpha, branch: 'slow/z' })).toEqual({
        state: 'open',
        number: 7,
        url: 'https://github.com/o/alpha/pull/7'
      })
    }).pipe(Effect.provide(reposLayer({ prWait: '100 millis' })))
  )

  it.live('looks up again once the cached answer expired', () =>
    Effect.gen(function* () {
      const repos = yield* Repos

      writeFileSync(ghLog, '')

      yield* repos.pullRequest({ repo: alpha, branch: 'fix/y' })
      yield* Effect.sleep('300 millis')
      yield* repos.pullRequest({ repo: alpha, branch: 'fix/y' })
      // The refresh runs behind the answer (the expired one, served at once).
      yield* Effect.sleep('300 millis')

      expect(ghCalls()).toBe(2)
    }).pipe(Effect.provide(reposLayer({ prTtl: '200 millis' })))
  )

  it.live('serves the expired answer at once while it looks up again', () =>
    Effect.gen(function* () {
      const repos = yield* Repos
      const open = { state: 'open', number: 7, url: 'https://github.com/o/alpha/pull/7' }

      expect(yield* repos.pullRequest({ repo: alpha, branch: 'slow/z' })).toEqual(open)

      yield* Effect.sleep('300 millis')

      // Expired: the lookup restarts (a second), the old answer comes back without waiting.
      const started = Date.now()

      expect(yield* repos.pullRequest({ repo: alpha, branch: 'slow/z' })).toEqual(open)
      expect(Date.now() - started).toBeLessThan(500)
    }).pipe(Effect.provide(reposLayer({ prTtl: '200 millis', prWait: '2 seconds' })))
  )
})

/** Branch clean-up: a clone of a local bare `origin`, its branches in every situation. */
const lab = path.join(base, 'branches')

const originDir = path.join(lab, 'origin.git')

const gamma = path.join(lab, 'gamma')

const gammaWorktree = path.join(lab, 'gamma-wt')

const broken = path.join(lab, 'broken')

const commit = (directory: string, message: string) => {
  git(directory, 'commit', '-q', '--allow-empty', '-m', message)

  return git(directory, 'rev-parse', 'HEAD').trim()
}

const createBranchFixture = () => {
  const seed = path.join(lab, 'seed')

  makeRepo(seed)
  git(lab, 'clone', '-q', '--bare', seed, originDir)
  git(lab, 'clone', '-q', originDir, gamma)
  git(lab, 'clone', '-q', originDir, broken)
  git(broken, 'remote', 'set-url', 'origin', path.join(lab, 'missing.git'))

  // On origin as a branch.
  git(gamma, 'switch', '-q', '-c', 'pushed')
  commit(gamma, 'Pushed work')
  git(gamma, 'push', '-q', 'origin', 'pushed')

  // Its PR's head (merged, branch deleted on GitHub: never pushed here).
  git(gamma, 'switch', '-q', '-c', 'merged-pr', 'main')
  const mergedTip = commit(gamma, 'PR work')

  // Behind its PR's head: the PR got one more commit (known here, the branch reset before it).
  git(gamma, 'switch', '-q', '-c', 'behind-pr', 'main')
  const behindTip = commit(gamma, 'First')
  const prHead = commit(gamma, 'Second')

  git(gamma, 'reset', '-q', '--hard', behindTip)

  // Only here: two commits, no PR.
  git(gamma, 'switch', '-q', '-c', 'local-only', 'main')
  commit(gamma, 'One')
  commit(gamma, 'Two local')

  // A PR whose head this clone never saw: git cannot tell, so not on GitHub.
  git(gamma, 'switch', '-q', '-c', 'stale-pr', 'main')
  commit(gamma, 'Stale')

  git(gamma, 'switch', '-q', 'main')
  git(gamma, 'worktree', 'add', '-q', '-b', 'in-worktree', gammaWorktree, 'main')

  writeFileSync(
    path.join(lab, 'pr-heads.json'),
    JSON.stringify([
      { headRefName: 'merged-pr', headRefOid: mergedTip },
      { headRefName: 'behind-pr', headRefOid: prHead },
      { headRefName: 'stale-pr', headRefOid: 'f'.repeat(40) }
    ])
  )
}

createBranchFixture()

const verdicts = (leftovers: ReadonlyArray<LeftoverBranch>) =>
  Object.fromEntries(
    leftovers.map(branch => [
      branch.name,
      branch.unique === undefined ? branch.onGitHub : `${branch.onGitHub} ${branch.unique}`
    ])
  )

describe('ReposLive branches', () => {
  it.live('reads HEAD switches only in their checkout and retains its original marker', () =>
    Effect.gen(function* () {
      const repos = yield* Repos
      const directory = path.join(lab, 'switched')
      addWorktree(solo, directory, 'feat/original')
      writeMarker(directory, 'feat/original')
      git(directory, 'switch', '-q', '-c', 'fix/follow-up')
      const history = Option.getOrUndefined(yield* repos.branchHistory(directory))
      expect(history?.original).toBe('feat/original')
      expect(history?.switches[0]).toEqual({
        from: 'feat/original',
        to: 'fix/follow-up',
        at: expect.any(Number)
      })
      expect(yield* repos.branchHistory(solo)).toEqual(Option.some({ switches: [] }))
      expect(yield* repos.branchHistory(notes)).toEqual(Option.none())
    }).pipe(Effect.provide(reposLayer()))
  )

  it.live('classifies leftover branches: on GitHub by origin or a PR head, else only here', () =>
    Effect.gen(function* () {
      const repos = yield* Repos

      writeFileSync(ghLog, '')

      const found = Option.getOrUndefined(yield* repos.branches({ primary: gamma, fresh: false }))

      expect(found?.defaultBranch).toBe('main')
      expect(found?.checkedOut).toEqual(
        new Map([
          ['in-worktree', gammaWorktree],
          ['main', gamma]
        ])
      )
      // Never the default branch or one checked out; only-local ones with their own commits.
      expect(verdicts(found?.leftovers ?? [])).toEqual({
        'behind-pr': true,
        'local-only': 'false 2',
        'merged-pr': true,
        pushed: true,
        'stale-pr': 'false 1'
      })
      expect(found?.leftovers.find(branch => branch.name === 'local-only')).toMatchObject({
        subject: 'Two local',
        tip: git(gamma, 'rev-parse', 'local-only').trim()
      })

      // One `gh` call for the repository, then cached; `fresh` asks again.
      expect(readFileSync(ghLog, 'utf8').trim()).toBe(
        `${gamma} pr list --state all --limit 1000 --json headRefName,headRefOid`
      )

      yield* repos.branches({ primary: gamma, fresh: false })
      expect(ghCalls()).toBe(1)

      yield* repos.branches({ primary: gamma, fresh: true, names: ['local-only'] })
      expect(ghCalls()).toBe(2)
    }).pipe(Effect.provide(reposLayer()))
  )

  it.live('narrows to the names asked; none without origin', () =>
    Effect.gen(function* () {
      const repos = yield* Repos

      const narrowed = yield* repos.branches({
        primary: gamma,
        fresh: false,
        names: ['pushed', 'main', 'in-worktree']
      })

      expect(Option.map(narrowed, facts => verdicts(facts.leftovers))).toEqual(
        Option.some({ pushed: true })
      )
      expect(yield* repos.branches({ primary: alpha, fresh: false })).toEqual(Option.none())
      expect(yield* repos.branches({ primary: path.join(base, 'nowhere'), fresh: false })).toEqual(
        Option.none()
      )
    }).pipe(Effect.provide(reposLayer()))
  )

  it.live('sees a branch origin dropped once fetched with --prune', () =>
    Effect.gen(function* () {
      const repos = yield* Repos

      git(originDir, 'branch', '-q', '-D', 'pushed')

      yield* repos.fetchOrigin(gamma)

      const found = yield* repos.branches({ primary: gamma, fresh: true, names: ['pushed'] })

      expect(Option.map(found, facts => verdicts(facts.leftovers))).toEqual(
        Option.some({ pushed: 'false 1' })
      )
    }).pipe(Effect.provide(reposLayer()))
  )

  it.live("fails a fetch origin does not answer with git's reason", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flatMap(Repos, repos => repos.fetchOrigin(broken)).pipe(
        Effect.flip
      )

      expect(error._tag).toBe('GitFetchError')
      expect(error.message).toContain('does not appear to be a git repository')
    }).pipe(Effect.provide(reposLayer()))
  )

  it.live('deletes a local branch; git refuses one checked out', () =>
    Effect.gen(function* () {
      const repos = yield* Repos

      git(gamma, 'branch', 'doomed', 'main')

      yield* repos.deleteBranch({ primary: gamma, name: 'doomed' })

      expect(git(gamma, 'branch', '--list', 'doomed').trim()).toBe('')

      const error = yield* repos
        .deleteBranch({ primary: gamma, name: 'in-worktree' })
        .pipe(Effect.flip)

      expect(error._tag).toBe('BranchDeleteError')
      expect(error.message).toContain('in-worktree')
      expect(git(gamma, 'branch', '--list', 'in-worktree').trim()).not.toBe('')
    }).pipe(Effect.provide(reposLayer()))
  )
})

describe('parseWorktreeList', () => {
  it('reads porcelain -z records: primary first, branches, detached, bare, prunable', () => {
    const output = [
      'worktree /r\0HEAD a\0branch refs/heads/main\0',
      'worktree /r-x\0HEAD b\0branch refs/heads/feat/x\0locked\0',
      'worktree /r-d\0HEAD c\0detached\0prunable gitdir file points to non-existent location\0',
      'worktree /bare\0bare\0',
      ''
    ].join('\0')

    expect(parseWorktreeList(output)).toEqual([
      { directory: '/r', branch: 'main', bare: false, prunable: false },
      { directory: '/r-x', branch: 'feat/x', bare: false, prunable: false },
      { directory: '/r-d', branch: undefined, bare: false, prunable: true },
      { directory: '/bare', branch: undefined, bare: true, prunable: false }
    ])
  })
})

describe('launcherRoots', () => {
  it('defaults to ~/dev/repos under the home directory', () => {
    expect(launcherRoots(Option.none(), '/home/me')).toEqual(['/home/me/dev/repos'])
  })

  it('reads VLTRA_LAUNCHER_ROOTS as a path list, expanding ~ and dropping relative entries', () => {
    expect(launcherRoots(Option.some('~/code: /srv/repos ::relative:~'), '/home/me')).toEqual([
      '/home/me/code',
      '/srv/repos',
      '/home/me'
    ])
  })
})
