import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer, Option } from 'effect'
import { fromSnapshot } from '@/domain/VltraModel'
import { loadLauncher } from '@/lib/data/vltra/launcher'
import { makeVltraStore, VltraStore } from '@/lib/data/vltra/store'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import { emptySnapshot } from '@/lib/services/opencode/testing/fake-opencode'
import { deleteBranches, deletionRefusal, onlyHereText } from '@/lib/data/vltra/branch-cleanup'
import type { LeftoverBranch, RepoWorktree } from '@/domain/Vltra'
import type { RepoBranches } from '@/lib/services/repos/service'
import { makeFakeRepos } from '@/lib/services/repos/testing/fake-repos'

const vltra = '/home/me/dev/repos/vltra'

const vltraX = '/home/me/dev/repos/vltra-feat-x'

const sha = (digit: string) => digit.repeat(40)

const branch = (
  name: string,
  onGitHub: LeftoverBranch['onGitHub'],
  tip: string,
  unique?: number
): LeftoverBranch => {
  const base: LeftoverBranch = { name, tip, subject: name, committedAt: 0, onGitHub }

  return unique === undefined ? base : { ...base, unique }
}

/** vltra's branches as git and GitHub answer now. */
const facts: RepoBranches = {
  defaultBranch: 'main',
  checkedOut: new Map([
    ['main', vltra],
    ['feat/x', vltraX]
  ]),
  leftovers: [
    branch('feat/merged', true, sha('a')),
    branch('spike/mine', false, sha('b'), 3),
    branch('feat/asking', 'unknown', sha('c'))
  ]
}

const setUp = Effect.gen(function* () {
  const repos = yield* makeFakeRepos([{ name: 'vltra', directory: vltra, worktrees: [] }])

  yield* repos.setBranches(vltra, facts)

  const store = yield* makeVltraStore(webUrl)
  yield* store.commit(view => ({
    ...view,
    connection: { ...view.connection, status: 'connected' }
  }))

  return { ...repos, store, layer: Layer.merge(repos.layer, Layer.succeed(VltraStore, store)) }
})

describe('deletionRefusal', () => {
  const none = Option.none<string>()

  it('lets a branch go when GitHub has it, or when only here and unmoved', () => {
    expect(deletionRefusal({ kind: 'github', name: 'feat/merged' }, facts, none)).toEqual(
      Option.none()
    )
    expect(
      deletionRefusal({ kind: 'local', name: 'spike/mine', tip: sha('b') }, facts, none)
    ).toEqual(Option.none())
  })

  it('never the default branch or one checked out, whatever was asked', () => {
    expect(deletionRefusal({ kind: 'local', name: 'main', tip: sha('0') }, facts, none)).toEqual(
      Option.some({ kind: 'kept', reason: 'it is the default branch' })
    )
    expect(deletionRefusal({ kind: 'github', name: 'feat/x' }, facts, none)).toEqual(
      Option.some({ kind: 'kept', reason: 'checked out in vltra-feat-x' })
    )
  })

  it('keeps one only here when asked as on GitHub, saying what it holds', () => {
    expect(deletionRefusal({ kind: 'github', name: 'spike/mine' }, facts, none)).toEqual(
      Option.some({ kind: 'kept', reason: '3 commits only on this machine' })
    )
    expect(deletionRefusal({ kind: 'github', name: 'feat/asking' }, facts, none)).toEqual(
      Option.some({ kind: 'kept', reason: 'could not read its pull requests on GitHub' })
    )
  })

  it('trusts no remote ref once a fetch failed', () => {
    expect(
      deletionRefusal({ kind: 'github', name: 'feat/merged' }, facts, Option.some('timed out'))
    ).toEqual(
      Option.some({ kind: 'kept', reason: 'could not fetch origin to check GitHub (timed out)' })
    )
  })

  it('keeps an only-local branch that moved since the confirmation; a gone one is gone', () => {
    expect(
      deletionRefusal({ kind: 'local', name: 'spike/mine', tip: sha('9') }, facts, none)
    ).toEqual(Option.some({ kind: 'kept', reason: 'it changed since' }))
    expect(deletionRefusal({ kind: 'github', name: 'feat/gone' }, facts, none)).toEqual(
      Option.some({ kind: 'gone' })
    )
  })

  it('says how many commits only this machine has', () => {
    expect(onlyHereText(branch('a', false, sha('1'), 1))).toBe('1 commit only on this machine')
    expect(onlyHereText(branch('a', false, sha('1')))).toBe('its commits are only on this machine')
  })
})

describe('deleteBranches', () => {
  it.effect(
    'excludes working, blocked, snoozed and unanswered sessions in their own checkout only',
    () =>
      Effect.gen(function* () {
        const repos = yield* setUp
        const idle = baseTime + 2500
        const directories = ['working', 'blocked', 'snoozed', 'answer', 'done']

        const worktrees = directories.map((name): RepoWorktree => ({
          directory: `${vltra}-${name}`,
          owner: 'other'
        }))

        yield* repos.setRepos([{ name: 'vltra', directory: vltra, worktrees }])

        const sessions = directories.map(name => {
          const row = sessionRecord(name, { directory: `${vltra}-${name}/src`, idle })

          if (name === 'done') return { ...row, handled: idle }

          if (name === 'snoozed') return { ...row, snoozed: { idle, until: idle + 86400000 } }

          return row
        })

        const model = fromSnapshot(
          {
            ...emptySnapshot,
            projects: [{ id: 'prj_vltra', directory: vltra }],
            sessions,
            running: ['working'],
            permissions: [{ id: 'per_1', sessionID: 'blocked', action: 'bash', resources: [] }]
          },
          idle,
          new Map()
        )

        yield* repos.store.commit(view => ({ ...view, model }))

        for (const name of directories) {
          yield* repos.setHistory(`${vltra}-${name}`, {
            original: `original/${name}`,
            switches: [
              { at: baseTime + 5000, from: `later/${name}`, to: 'main' },
              { at: baseTime + 4000, from: `used/${name}`, to: `later/${name}` },
              { at: baseTime + 1000, from: `start/${name}`, to: `used/${name}` }
            ]
          })
        }

        const leftovers = directories.flatMap(name =>
          ['start', 'used', 'later', 'original'].map(prefix =>
            branch(`${prefix}/${name}`, true, sha('a'))
          )
        )

        yield* repos.setBranches(vltra, { ...facts, leftovers })
        const list = yield* loadLauncher.pipe(Effect.provide(repos.layer))
        const entry = list.entries[0]
        expect(entry?.kind === 'repo' && entry.branches?.map(item => item.name)).toEqual([
          'later/snoozed',
          'later/answer',
          'start/done',
          'used/done',
          'later/done',
          'original/done'
        ])
      })
  )

  it.effect('keeps the branch of a reopened session whose worktree is gone', () =>
    Effect.gen(function* () {
      const repos = yield* setUp
      const directory = `${vltra}-feat-merged`
      const session = sessionRecord('reopened', { directory, idle: baseTime, reopened: baseTime })

      const model = fromSnapshot(
        {
          ...emptySnapshot,
          projects: [{ id: session.projectID, directory: vltra }],
          sessions: [session]
        },
        baseTime,
        new Map([[directory, true]])
      )

      yield* repos.store.commit(view => ({ ...view, model }))

      const result = yield* deleteBranches({
        repo: vltra,
        branches: [{ kind: 'github', name: 'feat/merged' }]
      }).pipe(Effect.provide(repos.layer))

      expect(result.branches).toEqual([
        { name: 'feat/merged', outcome: 'kept', reason: 'used by a session' }
      ])
      expect(yield* repos.deleted).toEqual([])
    })
  )

  it.effect('checks again when a session starts after review and keeps only its branches', () =>
    Effect.gen(function* () {
      const repos = yield* setUp
      const other = branch('feat/other', true, sha('d'))
      yield* repos.setBranches(vltra, { ...facts, leftovers: [...facts.leftovers, other] })
      const list = yield* loadLauncher.pipe(Effect.provide(repos.layer))
      expect(list.entries[0]).toMatchObject({ branches: [...facts.leftovers, other] })

      const model = fromSnapshot(
        {
          ...emptySnapshot,
          sessions: [sessionRecord('active', { directory: `${vltra}/src` })],
          running: ['active']
        },
        baseTime,
        new Map()
      )

      yield* repos.store.commit(view => ({ ...view, model }))
      yield* repos.setHistory(vltra, {
        switches: [
          { from: 'feat/merged', to: 'main', at: baseTime + 1000 },
          { from: 'feat/other', to: 'feat/merged', at: baseTime - 1000 }
        ]
      })

      const result = yield* deleteBranches({
        repo: vltra,
        branches: [
          { kind: 'github', name: 'feat/merged' },
          { kind: 'github', name: 'feat/other' }
        ]
      }).pipe(Effect.provide(repos.layer))

      expect(result.branches).toEqual([
        { name: 'feat/merged', outcome: 'kept', reason: 'used by a session' },
        { name: 'feat/other', outcome: 'deleted' }
      ])
      expect(yield* repos.deleted).toEqual([{ primary: vltra, name: 'feat/other' }])
    })
  )

  it.effect('keeps branches if session history or the OpenCode connection is unavailable', () =>
    Effect.gen(function* () {
      const repos = yield* setUp

      const model = fromSnapshot(
        { ...emptySnapshot, sessions: [sessionRecord('answer', { idle: baseTime })] },
        baseTime,
        new Map()
      )

      yield* repos.store.commit(view => ({ ...view, model }))
      yield* repos.setHistory(vltra, undefined)

      const remove = deleteBranches({
        repo: vltra,
        branches: [{ kind: 'github', name: 'feat/merged' }]
      }).pipe(Effect.provide(repos.layer))

      const kept = {
        branches: [
          { name: 'feat/merged', outcome: 'kept', reason: 'could not check session branches' }
        ]
      }

      expect(yield* remove).toEqual(kept)
      yield* repos.setHistory(vltra, { switches: [] })
      yield* repos.store.commit(view => ({
        ...view,
        connection: { ...view.connection, status: 'disconnected' }
      }))
      expect(yield* remove).toEqual(kept)
      expect(yield* repos.deleted).toEqual([])
    })
  )

  it.effect('fetches, reads GitHub fresh, deletes what is safe and keeps the rest with why', () =>
    Effect.gen(function* () {
      const repos = yield* setUp

      const result = yield* deleteBranches({
        repo: vltra,
        branches: [
          { kind: 'github', name: 'feat/merged' },
          { kind: 'github', name: 'spike/mine' },
          { kind: 'github', name: 'main' },
          { kind: 'github', name: 'feat/x' },
          { kind: 'github', name: 'feat/gone' }
        ]
      }).pipe(Effect.provide(repos.layer))

      expect(result.branches).toEqual([
        { name: 'feat/merged', outcome: 'deleted' },
        { name: 'spike/mine', outcome: 'kept', reason: '3 commits only on this machine' },
        { name: 'main', outcome: 'kept', reason: 'it is the default branch' },
        { name: 'feat/x', outcome: 'kept', reason: 'checked out in vltra-feat-x' },
        { name: 'feat/gone', outcome: 'kept', reason: 'it no longer exists' }
      ])
      expect(yield* repos.fetched).toEqual([vltra])
      expect(yield* repos.branchReads).toEqual([{ primary: vltra, fresh: true }])
      expect(yield* repos.deleted).toEqual([{ primary: vltra, name: 'feat/merged' }])
    })
  )

  it.effect('refuses every on-GitHub deletion when the fetch fails; only-local ones still go', () =>
    Effect.gen(function* () {
      const repos = yield* setUp

      yield* repos.setFetchFailure('Could not read from remote repository.')

      const result = yield* deleteBranches({
        repo: vltra,
        branches: [
          { kind: 'github', name: 'feat/merged' },
          { kind: 'local', name: 'spike/mine', tip: sha('b') }
        ]
      }).pipe(Effect.provide(repos.layer))

      expect(result.branches).toEqual([
        {
          name: 'feat/merged',
          outcome: 'kept',
          reason: 'could not fetch origin to check GitHub (Could not read from remote repository.)'
        },
        { name: 'spike/mine', outcome: 'deleted' }
      ])
      // No point asking GitHub fresh with stale remote refs.
      expect(yield* repos.branchReads).toEqual([{ primary: vltra, fresh: false }])
      expect(yield* repos.deleted).toEqual([{ primary: vltra, name: 'spike/mine' }])
    })
  )

  it.effect('deletes only-local branches without a fetch, only while their tip is unmoved', () =>
    Effect.gen(function* () {
      const repos = yield* setUp

      const result = yield* deleteBranches({
        repo: vltra,
        branches: [
          { kind: 'local', name: 'spike/mine', tip: sha('9') },
          { kind: 'local', name: 'feat/x', tip: sha('0') }
        ]
      }).pipe(Effect.provide(repos.layer))

      expect(result.branches).toEqual([
        { name: 'spike/mine', outcome: 'kept', reason: 'it changed since' },
        { name: 'feat/x', outcome: 'kept', reason: 'checked out in vltra-feat-x' }
      ])
      expect(yield* repos.fetched).toEqual([])
      expect(yield* repos.deleted).toEqual([])
    })
  )

  it.effect("keeps every branch of a repository without origin; refuses what isn't a primary", () =>
    Effect.gen(function* () {
      const repos = yield* setUp

      yield* repos.setBranches(vltra, undefined)

      const result = yield* deleteBranches({
        repo: vltra,
        branches: [{ kind: 'local', name: 'spike/mine', tip: sha('b') }]
      }).pipe(Effect.provide(repos.layer))

      expect(result.branches).toEqual([
        { name: 'spike/mine', outcome: 'kept', reason: 'no origin remote to compare with' }
      ])

      const error = yield* deleteBranches({
        repo: '/home/me/elsewhere',
        branches: [{ kind: 'github', name: 'feat/merged' }]
      }).pipe(Effect.provide(repos.layer), Effect.flip)

      expect(error._tag).toBe('NotACheckoutError')
    })
  )

  it.effect("reports git's refusal as the branch's reason", () =>
    Effect.gen(function* () {
      const repos = yield* setUp

      yield* repos.setDeleteFailure("cannot delete branch 'feat/merged' used by worktree at '/x'")

      const result = yield* deleteBranches({
        repo: vltra,
        branches: [{ kind: 'github', name: 'feat/merged' }]
      }).pipe(Effect.provide(repos.layer))

      expect(result.branches).toEqual([
        {
          name: 'feat/merged',
          outcome: 'kept',
          reason: "cannot delete branch 'feat/merged' used by worktree at '/x'"
        }
      ])
    })
  )
})
