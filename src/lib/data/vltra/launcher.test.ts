import { describe, expect, it } from '@effect/vitest'
import { Effect, Fiber, Layer, Option } from 'effect'
import { TestClock } from 'effect/testing'
import { busySessions, latestSessionIn } from '@/domain/Checkouts'
import {
  buildLauncher,
  loadLauncher,
  newSession,
  openCheckout,
  retireRefusal,
  retireWorktree,
  suggestBranch
} from '@/lib/data/vltra/launcher'
import { fromSnapshot } from '@/domain/VltraModel'
import type { OpenCodeSnapshot } from '@/domain/VltraModel'
import { buildRows } from '@/lib/data/vltra/snapshot'
import { VltraStore, makeVltraStore } from '@/lib/data/vltra/store'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import type { RepoCheckout } from '@/domain/Vltra'
import { makeFakeDirectories } from '@/lib/services/directories/testing/fake-directories'
import { makeFakeDocker } from '@/lib/services/docker/testing/fake-docker'
import type { FakeDocker } from '@/lib/services/docker/testing/fake-docker'
import { OpenCodeRejectedError, OpenCodeRequestError } from '@/lib/services/opencode/errors'
import { emptySnapshot, makeFakeOpenCode } from '@/lib/services/opencode/testing/fake-opencode'
import type { FakeOpenCode } from '@/lib/services/opencode/testing/fake-opencode'
import { Repos } from '@/lib/services/repos/service'
import type { CheckoutInfo } from '@/lib/services/repos/service'
import { makeFakeRepos } from '@/lib/services/repos/testing/fake-repos'
import type { FakeRepos } from '@/lib/services/repos/testing/fake-repos'
import { makeFakeWorktrees } from '@/lib/services/worktrees/testing/fake-worktrees'
import type { FakeWorktrees } from '@/lib/services/worktrees/testing/fake-worktrees'

const minute = 60_000

const repos = '/home/me/dev/repos'

const vltra = `${repos}/vltra`

const vltraX = `${repos}/vltra-feat-x`

const vltraPi = `${repos}/vltra-pi-thing`

const box = `${repos}/box`

const anvil = `${repos}/anvil`

const zinc = `${repos}/zinc`

const subs = '/home/me/subs'

const vltraRepo: RepoCheckout = {
  name: 'vltra',
  directory: vltra,
  branch: 'main',
  worktrees: [
    { directory: vltraPi, branch: 'pi/thing', owner: 'other' },
    { directory: vltraX, branch: 'feat/x', owner: 'dotfiles' }
  ]
}

/** `vltra` with its Pi worktree replaced by an idle, dotfiles-owned one. */
const retirable: RepoCheckout = {
  ...vltraRepo,
  worktrees: [{ directory: vltraPi, branch: 'feat/done', owner: 'dotfiles' }]
}

const checkouts: ReadonlyArray<RepoCheckout> = [
  { name: 'anvil', directory: anvil, worktrees: [] },
  vltraRepo,
  { name: 'box', directory: box, worktrees: [] },
  { name: 'zinc', directory: zinc, worktrees: [] }
]

const finished = (at: number) => ({ idle: at, outcome: 'succeeded' as const })

const snapshot: OpenCodeSnapshot = {
  ...emptySnapshot,
  sessions: [
    sessionRecord('ses_main_old', { ...finished(baseTime + minute), handled: baseTime + minute }),
    sessionRecord('ses_main_new', { ...finished(baseTime + 3 * minute) }),
    // A subfolder counts toward the primary.
    sessionRecord('ses_main_sub', {
      directory: `${vltra}/app`,
      ...finished(baseTime + 2 * minute),
      handled: baseTime + 2 * minute
    }),
    sessionRecord('ses_x_run', { directory: vltraX, created: baseTime + 4 * minute }),
    sessionRecord('ses_x_wait', { directory: vltraX, created: baseTime + minute }),
    sessionRecord('ses_box', {
      projectID: 'prj_box',
      directory: box,
      ...finished(baseTime + 5 * minute)
    }),
    // `vltra-launcher` is not inside `vltra`.
    sessionRecord('ses_sibling', { directory: `${repos}/vltra-launcher`, ...finished(baseTime) }),
    sessionRecord('ses_subs', { projectID: 'global', directory: subs, ...finished(baseTime) }),
    // A deleted folder inside zinc never counts.
    sessionRecord('ses_zinc_gone', { directory: `${zinc}/tmp`, ...finished(baseTime + 9 * minute) })
  ],
  running: ['ses_x_run'],
  permissions: [{ id: 'per_1', sessionID: 'ses_x_wait', action: 'bash', resources: [] }],
  projects: [
    { id: 'prj_vltra', name: 'vltra', directory: vltra },
    { id: 'prj_box', name: 'box', directory: box },
    { id: 'global', directory: '/' }
  ]
}

const model = fromSnapshot(snapshot, baseTime + 10 * minute, new Map([[`${zinc}/tmp`, true]]))

const rows = buildRows(model, webUrl)

const launcher = () =>
  buildLauncher({
    repos: checkouts,
    folders: [subs],
    pullRequests: new Map([
      [vltraX, { state: 'merged', number: 12, url: 'https://github.com/o/vltra/pull/12' }]
    ]),
    projects: snapshot.projects,
    rows,
    now: baseTime + 10 * minute
  })

describe('buildLauncher', () => {
  it('orders repositories by their latest agent activity, then by name', () => {
    // vltra's worktree runs right now (active at the snapshot), box finished 5 minutes ago.
    expect(launcher().entries.map(entry => entry.name)).toEqual([
      'vltra',
      'box',
      'subs',
      'anvil',
      'zinc'
    ])
  })

  it("merges OpenCode's projects by directory and tallies each checkout's sessions", () => {
    const entry = launcher().entries.find(item => item.name === 'vltra')

    expect(entry).toMatchObject({
      directory: vltra,
      branch: 'main',
      projectID: 'prj_vltra',
      sessions: { blocked: 0, working: 0, finished: 1, handled: 2 },
      latestSession: 'ses_main_new',
      activeAt: baseTime + 3 * minute
    })
    expect(entry?.lastActivity).toBe(baseTime + 10 * minute)
    expect(entry?.worktrees).toEqual([
      {
        directory: vltraX,
        branch: 'feat/x',
        owner: 'dotfiles',
        pr: { state: 'merged', number: 12, url: 'https://github.com/o/vltra/pull/12' },
        sessions: { blocked: 1, working: 1, finished: 0, handled: 0 },
        latestSession: 'ses_x_run',
        activeAt: entry?.worktrees[0]?.activeAt
      },
      {
        directory: vltraPi,
        branch: 'pi/thing',
        owner: 'other',
        pr: { state: 'unknown' },
        sessions: { blocked: 0, working: 0, finished: 0, handled: 0 },
        latestSession: undefined,
        activeAt: undefined
      }
    ])
  })

  it('leaves repositories OpenCode never opened without a project or sessions', () => {
    expect(launcher().entries.find(item => item.name === 'anvil')).toEqual({
      kind: 'repo',
      name: 'anvil',
      directory: anvil,
      projectID: undefined,
      sessions: { blocked: 0, working: 0, finished: 0, handled: 0 },
      latestSession: undefined,
      activeAt: undefined,
      worktrees: [],
      lastActivity: undefined
    })
    expect(launcher().entries.find(item => item.name === 'zinc')?.latestSession).toBeUndefined()
  })

  it('lists plain-folder roots with their own sessions, without a project or worktrees', () => {
    expect(launcher().entries.find(item => item.name === 'subs')).toEqual({
      kind: 'folder',
      name: 'subs',
      directory: subs,
      sessions: { blocked: 0, working: 0, finished: 1, handled: 0 },
      latestSession: 'ses_subs',
      activeAt: baseTime,
      worktrees: [],
      lastActivity: baseTime
    })
  })
})

describe('latestSessionIn and busySessions', () => {
  it('finds the newest live root session in a checkout or below it', () => {
    expect(latestSessionIn(rows, vltra)).toBe('ses_main_new')
    expect(latestSessionIn(rows, vltraX)).toBe('ses_x_run')
    expect(latestSessionIn(rows, `${vltra}/app`)).toBe('ses_main_sub')
    expect(latestSessionIn(rows, zinc)).toBeUndefined()
  })

  it('lists working and blocked sessions in a checkout', () => {
    expect(busySessions(rows, vltraX).map(row => row.id)).toEqual(['ses_x_wait', 'ses_x_run'])
    expect(busySessions(rows, vltra)).toEqual([])
  })
})

const worktreeInfo = (overrides: Partial<CheckoutInfo> = {}): Option.Option<CheckoutInfo> =>
  Option.some({
    directory: vltraX,
    primary: vltra,
    linked: true,
    branch: 'feat/x',
    owner: 'dotfiles',
    ...overrides
  })

describe('retireRefusal', () => {
  it('allows idle linked worktrees on a branch, dotfiles-owned or Pi-made', () => {
    expect(retireRefusal(worktreeInfo({ directory: vltraPi }), rows)).toEqual(Option.none())
    expect(retireRefusal(worktreeInfo({ directory: vltraPi, owner: 'other' }), rows)).toEqual(
      Option.none()
    )
    expect(retireRefusal(worktreeInfo(), rows)).toEqual(
      Option.some('2 sessions there are working or blocked')
    )
    expect(retireRefusal(worktreeInfo({ owner: 'other' }), rows)).toEqual(
      Option.some('2 sessions there are working or blocked')
    )
    expect(
      retireRefusal(worktreeInfo({ directory: vltraPi, owner: 'other', branch: undefined }), rows)
    ).toEqual(
      Option.some('No branch checked out there (detached); Vltra retires worktrees on a branch')
    )
    expect(retireRefusal(worktreeInfo({ directory: vltra, linked: false }), rows)).toEqual(
      Option.some('The primary checkout cannot be retired')
    )
    expect(retireRefusal(Option.none(), rows)).toEqual(Option.some('Not a git checkout'))
    expect(retireRefusal(worktreeInfo({ directory: vltra }), rows)).toEqual(
      Option.some('A session there is snoozed or needs attention')
    )
  })
})

/**
 * Fake OpenCode, repositories, worktree retirement and Docker, and a store holding the watcher's
 * view.
 */
const services = (
  fake: FakeOpenCode,
  fakeRepos: FakeRepos,
  fakeWorktrees: FakeWorktrees,
  fakeDocker: FakeDocker
) =>
  Effect.map(makeFakeDirectories(), directories =>
    Layer.mergeAll(
      fake.layer,
      fakeRepos.layer,
      fakeWorktrees.layer,
      fakeDocker.layer,
      directories.layer,
      Layer.effect(
        VltraStore,
        Effect.gen(function* () {
          const store = yield* makeVltraStore(webUrl)

          yield* store.commit(view => ({
            ...view,
            model,
            connection: { ...view.connection, status: 'connected' }
          }))

          return store
        })
      )
    )
  )

const setUp = Effect.gen(function* () {
  const fake = yield* makeFakeOpenCode(snapshot)
  const fakeRepos = yield* makeFakeRepos(checkouts, [subs])
  const fakeWorktrees = yield* makeFakeWorktrees()
  const fakeDocker = yield* makeFakeDocker()

  return {
    fake,
    fakeRepos,
    fakeWorktrees,
    fakeDocker,
    layer: yield* services(fake, fakeRepos, fakeWorktrees, fakeDocker)
  }
})

describe('loadLauncher', () => {
  it.effect("scans with OpenCode's project folders and looks up each worktree branch's PR", () =>
    Effect.gen(function* () {
      const { fakeRepos, layer } = yield* setUp

      yield* fakeRepos.setPullRequest(vltra, 'feat/x', { state: 'open', number: 3 })

      const list = yield* loadLauncher.pipe(Effect.provide(layer))

      expect(yield* fakeRepos.listed).toEqual([[vltra, box]])
      expect(
        list.entries.find(entry => entry.name === 'vltra')?.worktrees.map(item => item.pr)
      ).toEqual([{ state: 'open', number: 3 }, { state: 'none' }])
      expect(list.entries.find(entry => entry.directory === subs)?.kind).toBe('folder')
    })
  )

  it.effect(
    "carries each repository's leftover branches, from the cache; none without origin",
    () =>
      Effect.gen(function* () {
        const { fakeRepos, layer } = yield* setUp

        yield* fakeRepos.setBranches(vltra, {
          defaultBranch: 'main',
          checkedOut: new Map([['main', vltra]]),
          leftovers: [
            {
              name: 'feat/old',
              tip: 'a'.repeat(40),
              subject: 'Old',
              committedAt: 1,
              onGitHub: true
            }
          ]
        })

        const list = yield* loadLauncher.pipe(Effect.provide(layer))
        const repo = (name: string) => list.entries.find(entry => entry.name === name)

        expect(repo('vltra')).toMatchObject({
          branches: [{ name: 'feat/old', onGitHub: true }]
        })
        expect(repo('box')).not.toHaveProperty('branches')
        // The list never waits for GitHub afresh: cached answers only.
        expect((yield* fakeRepos.branchReads).every(read => !read.fresh)).toBe(true)
      })
  )

  it.effect('waits on all PR lookups at once: a cold cache costs one wait, not one a batch', () =>
    Effect.gen(function* () {
      const many: RepoCheckout = {
        name: 'many',
        directory: '/home/me/dev/repos/many',
        branch: 'main',
        worktrees: Array.from({ length: 40 }, (_, index) => ({
          directory: `/home/me/dev/repos/many-${index}`,
          branch: `feat/${index}`,
          owner: 'dotfiles'
        }))
      }

      const fake = yield* makeFakeOpenCode(snapshot)
      const fakeRepos = yield* makeFakeRepos([many])

      const layer = yield* services(
        fake,
        fakeRepos,
        yield* makeFakeWorktrees(),
        yield* makeFakeDocker()
      )

      const known = yield* Effect.provide(
        Effect.gen(function* () {
          return yield* Repos
        }),
        fakeRepos.layer
      )

      // Every lookup is new: each answers only after `Repos`' longest wait.
      const fiber = yield* loadLauncher.pipe(
        Effect.provideService(Repos, {
          ...known,
          pullRequest: input => Effect.delay(known.pullRequest(input), '2500 millis')
        }),
        Effect.provide(layer),
        Effect.forkChild
      )

      yield* TestClock.adjust('2500 millis')

      const list = yield* Fiber.join(fiber)

      expect(list.entries[0]?.worktrees).toHaveLength(40)
    })
  )
})

describe('openCheckout', () => {
  it.effect('resumes the latest root session there', () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp

      expect(yield* openCheckout({ directory: vltraX }).pipe(Effect.provide(layer))).toEqual({
        sessionID: 'ses_x_run',
        created: false
      })
      expect(yield* fake.calls).toEqual([])
    })
  )

  it.effect('creates an empty session in a checkout without one', () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp

      expect(yield* openCheckout({ directory: vltraPi }).pipe(Effect.provide(layer))).toEqual({
        sessionID: 'ses_created_1',
        created: true
      })
      expect((yield* fake.calls).filter(call => call.op === 'createSession')).toEqual([
        { op: 'createSession', directory: vltraPi, title: undefined }
      ])
    })
  )

  it.effect('refuses a folder that is not a checkout', () =>
    Effect.gen(function* () {
      const { layer } = yield* setUp

      const error = yield* openCheckout({ directory: '/tmp/elsewhere' }).pipe(
        Effect.provide(layer),
        Effect.flip
      )

      expect(error._tag).toBe('NotACheckoutError')
    })
  )
})

describe('newSession', () => {
  it.effect('always creates a new empty session, even where one exists', () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp

      expect(yield* newSession({ directory: vltraX }).pipe(Effect.provide(layer))).toEqual({
        sessionID: 'ses_created_1'
      })
      expect((yield* fake.calls).filter(call => call.op === 'createSession')).toEqual([
        { op: 'createSession', directory: vltraX, title: undefined }
      ])
    })
  )

  it.effect('creates one in a plain-folder launcher root', () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp

      expect(yield* newSession({ directory: subs }).pipe(Effect.provide(layer))).toEqual({
        sessionID: 'ses_created_1'
      })
      expect((yield* fake.calls).filter(call => call.op === 'createSession')).toEqual([
        { op: 'createSession', directory: subs, title: undefined }
      ])
    })
  )

  it.effect('refuses a folder that is not a checkout or a launcher root', () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp

      const error = yield* newSession({ directory: '/tmp/elsewhere' }).pipe(
        Effect.provide(layer),
        Effect.flip
      )

      expect(error._tag).toBe('NotACheckoutError')
      expect(yield* fake.calls).toEqual([])
    })
  )
})

describe('retireWorktree', () => {
  it.effect('removes an idle dotfiles worktree through OpenCode, without force', () =>
    Effect.gen(function* () {
      const { fake, fakeRepos, fakeWorktrees, layer } = yield* setUp

      yield* fakeRepos.setRepos([retirable])

      yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer)
      )

      expect((yield* fake.calls).filter(call => call.op === 'removeWorktree')).toEqual([
        { op: 'removeWorktree', projectID: 'prj_vltra', directory: vltraPi }
      ])
      expect(yield* fakeWorktrees.retired).toEqual([])
    })
  )

  it.effect('retires an idle Pi worktree through worktree-manage, never OpenCode', () =>
    Effect.gen(function* () {
      const { fake, fakeWorktrees, layer } = yield* setUp

      yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer)
      )

      expect(yield* fakeWorktrees.retired).toEqual([{ primary: vltra, directory: vltraPi }])
      expect((yield* fake.calls).filter(call => call.op === 'removeWorktree')).toEqual([])
    })
  )

  it.effect('then deletes its branch when GitHub has it, checked after a fetch', () =>
    Effect.gen(function* () {
      const { fakeRepos, layer } = yield* setUp

      yield* fakeRepos.setBranches(vltra, {
        defaultBranch: 'main',
        checkedOut: new Map([['main', vltra]]),
        leftovers: [
          { name: 'pi/thing', tip: 'a'.repeat(40), subject: 'S', committedAt: 1, onGitHub: true }
        ]
      })

      const retired = yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer)
      )

      expect(retired).toEqual({ branch: { name: 'pi/thing', outcome: 'deleted' } })
      expect(yield* fakeRepos.fetched).toEqual([vltra])
      expect(yield* fakeRepos.branchReads).toEqual([{ primary: vltra, fresh: true }])
      expect(yield* fakeRepos.deleted).toEqual([{ primary: vltra, name: 'pi/thing' }])
    })
  )

  it.effect('keeps a branch only on this machine, saying how many commits', () =>
    Effect.gen(function* () {
      const { fakeRepos, layer } = yield* setUp

      yield* fakeRepos.setBranches(vltra, {
        defaultBranch: 'main',
        checkedOut: new Map([['main', vltra]]),
        leftovers: [
          {
            name: 'pi/thing',
            tip: 'a'.repeat(40),
            subject: 'S',
            committedAt: 1,
            onGitHub: false,
            unique: 3
          }
        ]
      })

      const retired = yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer)
      )

      expect(retired).toEqual({
        branch: { name: 'pi/thing', outcome: 'kept', reason: '3 commits only on this machine' }
      })
      expect(yield* fakeRepos.deleted).toEqual([])
    })
  )

  it.effect('leaves the branch alone when asked (Clean up deletes them together after)', () =>
    Effect.gen(function* () {
      const { fakeRepos, fakeWorktrees, layer } = yield* setUp

      const retired = yield* retireWorktree({
        projectID: 'prj_vltra',
        directory: vltraPi,
        keepBranch: true
      }).pipe(Effect.provide(layer))

      expect(retired).toEqual({})
      expect(yield* fakeWorktrees.retired).toEqual([{ primary: vltra, directory: vltraPi }])
      expect(yield* fakeRepos.fetched).toEqual([])
      expect(yield* fakeRepos.branchReads).toEqual([])
    })
  )

  it.effect('says nothing of a branch that is already gone', () =>
    Effect.gen(function* () {
      const { fakeRepos, layer } = yield* setUp

      yield* fakeRepos.setBranches(vltra, {
        defaultBranch: 'main',
        checkedOut: new Map([['main', vltra]]),
        leftovers: []
      })

      const retired = yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer)
      )

      expect(retired).toEqual({})
    })
  )

  it.effect("passes worktree-manage's refusal through", () =>
    Effect.gen(function* () {
      const { fakeWorktrees, layer } = yield* setUp

      yield* fakeWorktrees.setRefusal('Checkout dirty or unavailable; checkout kept')

      const error = yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer),
        Effect.flip
      )

      expect(error._tag).toBe('WorktreeRetireError')
      expect(error.message).toBe('Checkout dirty or unavailable; checkout kept')
    })
  )

  it.effect('refuses busy, detached or primary checkouts before calling anything', () =>
    Effect.gen(function* () {
      const { fake, fakeRepos, fakeWorktrees, layer } = yield* setUp

      const busy = yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraX }).pipe(
        Effect.provide(layer),
        Effect.flip
      )

      const primary = yield* retireWorktree({ projectID: 'prj_vltra', directory: vltra }).pipe(
        Effect.provide(layer),
        Effect.flip
      )

      yield* fakeRepos.setRepos([
        { ...vltraRepo, worktrees: [{ directory: vltraPi, owner: 'other' }] }
      ])

      const detached = yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer),
        Effect.flip
      )

      expect(busy._tag).toBe('RetireRefusedError')
      expect(busy).toMatchObject({ reason: '2 sessions there are working or blocked' })
      expect(primary._tag).toBe('RetireRefusedError')
      expect(primary).toMatchObject({ reason: 'The primary checkout cannot be retired' })
      expect(detached._tag).toBe('RetireRefusedError')
      expect(detached).toMatchObject({
        reason: 'No branch checked out there (detached); Vltra retires worktrees on a branch'
      })
      expect((yield* fake.calls).filter(call => call.op === 'removeWorktree')).toEqual([])
      expect(yield* fakeWorktrees.retired).toEqual([])
    })
  )

  it.effect("passes OpenCode's refusal through", () =>
    Effect.gen(function* () {
      const { fake, fakeRepos, layer } = yield* setUp

      yield* fakeRepos.setRepos([retirable])

      yield* fake.setLauncherBehavior({
        removeWorktree: () =>
          Effect.fail(
            new OpenCodeRejectedError({
              operation: 'worktree.remove',
              message: 'worktree-manage: refusing dirty checkout'
            })
          )
      })

      const error = yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer),
        Effect.flip
      )

      expect(error._tag).toBe('OpenCodeRejectedError')
      expect(error.message).toBe('worktree-manage: refusing dirty checkout')
    })
  )

  const container = (id: string, labels: Readonly<Record<string, string>>) => ({
    id: id.repeat(64),
    name: `test-pg-${id}`,
    labels
  })

  // Its own (o-o's, and yolk-sdk's under a folder of it), the primary's, a sibling sharing its
  // name as a prefix, and one with no test label.
  const testContainers = [
    container('a', { 'o-o.test-pg': vltraPi }),
    container('b', { 'yolk.test-pg': `${vltraPi}/packages/sdk/` }),
    container('c', { 'o-o.test-pg': vltra }),
    container('d', { 'o-o.test-pg': `${vltraPi}-2` }),
    container('e', { 'other.label': vltraPi })
  ]

  it.effect("then removes the checkout's test databases, and only its own", () =>
    Effect.gen(function* () {
      const { fakeDocker, layer } = yield* setUp

      yield* fakeDocker.setContainers(testContainers)

      const retired = yield* retireWorktree({
        projectID: 'prj_vltra',
        directory: vltraPi,
        keepBranch: true
      }).pipe(Effect.provide(layer))

      expect(retired).toEqual({ testDatabases: { outcome: 'removed', count: 2 } })
      expect(yield* fakeDocker.removals).toEqual([['a'.repeat(64), 'b'.repeat(64)]])
      expect((yield* fakeDocker.containers).map(item => item.name)).toEqual([
        'test-pg-c',
        'test-pg-d',
        'test-pg-e'
      ])
    })
  )

  it.effect('removes what is labelled dev.checkout exactly for it: containers, then volumes', () =>
    Effect.gen(function* () {
      const { fakeDocker, layer } = yield* setUp

      // Its own (dev.checkout, test:pg, both), the primary's, and a nested checkout's, which a
      // dev.checkout label names as another checkout.
      yield* fakeDocker.setContainers([
        container('a', { 'dev.checkout': vltraPi, 'dev.role': 'dev-db' }),
        container('b', { 'dev.checkout': vltra }),
        container('c', { 'o-o.test-pg': vltraPi }),
        container('d', { 'dev.checkout': `${vltraPi}/nested` }),
        container('e', { 'o-o.test-pg': vltraPi, 'dev.checkout': vltraPi })
      ])
      yield* fakeDocker.setVolumes([
        { name: 'neo-dev-pg-a', labels: { 'dev.checkout': vltraPi } },
        { name: 'neo-dev-pg-b', labels: { 'dev.checkout': vltra } },
        { name: 'neo-dev-pg-d', labels: { 'dev.checkout': `${vltraPi}/nested` } },
        { name: 'unlabelled', labels: {} }
      ])

      const retired = yield* retireWorktree({
        projectID: 'prj_vltra',
        directory: vltraPi,
        keepBranch: true
      }).pipe(Effect.provide(layer))

      expect(retired).toEqual({ testDatabases: { outcome: 'removed', count: 3, volumes: 1 } })
      expect(yield* fakeDocker.removals).toEqual([
        ['c'.repeat(64), 'e'.repeat(64), 'a'.repeat(64)],
        ['volume neo-dev-pg-a']
      ])
      expect((yield* fakeDocker.containers).map(item => item.name)).toEqual([
        'test-pg-b',
        'test-pg-d'
      ])
      expect((yield* fakeDocker.volumes).map(item => item.name)).toEqual([
        'neo-dev-pg-b',
        'neo-dev-pg-d',
        'unlabelled'
      ])
    })
  )

  it.effect('says only what stayed: volumes untried after its containers stay', () =>
    Effect.gen(function* () {
      const { fakeDocker, layer } = yield* setUp

      const retire = retireWorktree({
        projectID: 'prj_vltra',
        directory: vltraPi,
        keepBranch: true
      }).pipe(Effect.provide(layer))

      yield* fakeDocker.setContainers([container('a', { 'dev.checkout': vltraPi })])
      yield* fakeDocker.setVolumes([{ name: 'neo-dev-pg-a', labels: { 'dev.checkout': vltraPi } }])
      yield* fakeDocker.setRemoveFailure(true)

      expect(yield* retire).toEqual({
        testDatabases: {
          outcome: 'kept',
          count: 1,
          volumes: 1,
          reason: 'Docker could not remove it'
        }
      })
      expect(yield* fakeDocker.removals).toEqual([['a'.repeat(64)]])

      yield* fakeDocker.setRemoveFailure(false)
      yield* fakeDocker.setVolumeRemoveFailure(true)

      expect(yield* retire).toEqual({
        testDatabases: {
          outcome: 'kept',
          count: 0,
          volumes: 1,
          reason: 'Docker could not remove it'
        }
      })
      expect(yield* fakeDocker.containers).toEqual([])

      yield* fakeDocker.setVolumeRemoveFailure(false)

      expect(yield* retire).toEqual({ testDatabases: { outcome: 'removed', count: 0, volumes: 1 } })
      expect(yield* fakeDocker.volumes).toEqual([])
    })
  )

  it.effect('never fails the retirement over Docker, saying what was left', () =>
    Effect.gen(function* () {
      const { fakeDocker, fakeWorktrees, layer } = yield* setUp

      const retire = retireWorktree({
        projectID: 'prj_vltra',
        directory: vltraPi,
        keepBranch: true
      }).pipe(Effect.provide(layer))

      yield* fakeDocker.setContainers(testContainers)
      yield* fakeDocker.setRemoveFailure(true)

      expect(yield* retire).toEqual({
        testDatabases: { outcome: 'kept', count: 2, reason: 'Docker could not remove it' }
      })

      yield* fakeDocker.setUnavailable('unreachable')

      expect(yield* retire).toEqual({
        testDatabases: { outcome: 'unchecked', reason: 'Docker unreachable' }
      })

      yield* fakeDocker.setUnavailable('missing')

      expect(yield* retire).toEqual({})
      expect(yield* fakeWorktrees.retired).toHaveLength(3)
    })
  )

  it.effect('leaves test databases alone when the retirement is refused', () =>
    Effect.gen(function* () {
      const { fakeDocker, fakeWorktrees, layer } = yield* setUp

      yield* fakeDocker.setContainers(testContainers)
      yield* fakeWorktrees.setRefusal('Checkout dirty or unavailable; checkout kept')

      yield* retireWorktree({ projectID: 'prj_vltra', directory: vltraPi }).pipe(
        Effect.provide(layer),
        Effect.flip
      )

      expect(yield* fakeDocker.removals).toEqual([])
    })
  )
})

describe('suggestBranch', () => {
  const task = 'Add a launcher palette to Vltra'

  it.effect("uses the model's answer when it is one valid branch name", () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp

      yield* fake.setLauncherBehavior({
        generateText: () => Effect.succeed('`feat/launcher-palette`\n')
      })

      expect(yield* suggestBranch({ task }).pipe(Effect.provide(layer))).toEqual({
        branch: 'feat/launcher-palette',
        source: 'model'
      })
      expect((yield* fake.calls).find(call => call.op === 'generateText')).toMatchObject({
        op: 'generateText'
      })
    })
  )

  it.effect('retries invalid output, a refused request or a timeout before falling back', () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp

      for (const first of [
        Effect.succeed('Here is the name: feat/launcher'),
        Effect.fail(new OpenCodeRequestError({ operation: 'generate.text', message: 'down' })),
        Effect.never
      ]) {
        let calls = 0
        yield* fake.setLauncherBehavior({
          generateText: () => (++calls === 1 ? first : Effect.succeed('feat/launcher'))
        })

        const fiber = yield* suggestBranch({ task }).pipe(Effect.provide(layer), Effect.forkChild)

        yield* TestClock.adjust('6 seconds')
        expect(yield* Fiber.join(fiber)).toEqual({ branch: 'feat/launcher', source: 'model' })
        expect(calls).toBe(2)
      }
    })
  )

  it.effect('accepts a model answer after the old four-second limit', () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp
      yield* fake.setLauncherBehavior({
        generateText: () => Effect.as(Effect.sleep('5 seconds'), 'feat/launcher')
      })
      const fiber = yield* suggestBranch({ task }).pipe(Effect.provide(layer), Effect.forkChild)

      yield* TestClock.adjust('5 seconds')
      expect(yield* Fiber.join(fiber)).toEqual({ branch: 'feat/launcher', source: 'model' })
    })
  )

  it.effect('falls back after two invalid answers, errors or timeouts', () =>
    Effect.gen(function* () {
      const { fake, layer } = yield* setUp
      const fallback = { branch: 'feat/add-launcher-palette-vltra', source: 'fallback' }

      yield* fake.setLauncherBehavior({
        generateText: () => Effect.succeed('Sure! Here is a branch: feat/launcher')
      })
      expect(yield* suggestBranch({ task }).pipe(Effect.provide(layer))).toEqual(fallback)

      yield* fake.setLauncherBehavior({
        generateText: () =>
          Effect.fail(new OpenCodeRequestError({ operation: 'generate.text', message: 'no model' }))
      })
      expect(yield* suggestBranch({ task }).pipe(Effect.provide(layer))).toEqual(fallback)

      yield* fake.setLauncherBehavior({
        generateText: () => Effect.as(Effect.sleep('10 seconds'), 'feat/too-late')
      })

      const fiber = yield* suggestBranch({ task }).pipe(Effect.provide(layer), Effect.forkChild)

      yield* TestClock.adjust('12 seconds')

      expect(yield* Fiber.join(fiber)).toEqual(fallback)
      expect((yield* fake.calls).filter(call => call.op === 'generateText')).toHaveLength(6)
    })
  )
})
