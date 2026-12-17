import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { RpcTest } from 'effect/rpc'
import { ProjectRefused, ProjectRpcs } from '@/domain/ProjectRpcs'
import { fromSnapshot } from '@/domain/VltraModel'
import type { OpenCodeSnapshot } from '@/domain/VltraModel'
import type { RepoCheckout } from '@/domain/Vltra'
import { VltraStore, makeVltraStore } from '@/lib/data/vltra/store'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import { makeFakeDirectories } from '@/lib/services/directories/testing/fake-directories'
import { makeFakeDocker } from '@/lib/services/docker/testing/fake-docker'
import { emptySnapshot, makeFakeOpenCode } from '@/lib/services/opencode/testing/fake-opencode'
import { makeFakeRepos } from '@/lib/services/repos/testing/fake-repos'
import { makeFakeWorktrees } from '@/lib/services/worktrees/testing/fake-worktrees'
import { ProjectRpcHandlers } from '@/server/projects/project-rpc-handlers.server'

// The project RPCs in-process (`RpcTest`): the real handlers over the real Effects, with fake
// OpenCode, repositories, worktree-manage and Docker (never a live service or a real checkout).

const repos = '/home/me/dev/repos'

const vltra = `${repos}/vltra`

const vltraPi = `${repos}/vltra-pi-thing`

const checkouts: ReadonlyArray<RepoCheckout> = [
  {
    name: 'vltra',
    directory: vltra,
    branch: 'main',
    worktrees: [{ directory: vltraPi, branch: 'pi/thing', owner: 'other' }]
  }
]

const idle = baseTime + 60_000

const snapshot: OpenCodeSnapshot = {
  ...emptySnapshot,
  projects: [
    { id: 'prj_vltra', name: 'vltra', directory: vltra },
    { id: 'prj_old', name: 'old', directory: `${repos}/old` }
  ],
  sessions: [
    sessionRecord('ses_working', { idle }),
    sessionRecord('ses_old', { projectID: 'prj_old', directory: `${repos}/old`, idle })
  ],
  running: ['ses_working']
}

const setUp = Effect.gen(function* () {
  const fake = yield* makeFakeOpenCode(snapshot)
  const fakeRepos = yield* makeFakeRepos(checkouts)
  const worktrees = yield* makeFakeWorktrees()
  const docker = yield* makeFakeDocker()
  const directories = yield* makeFakeDirectories([])

  const store = Layer.effect(
    VltraStore,
    Effect.gen(function* () {
      const created = yield* makeVltraStore(webUrl)

      yield* created.commit(view => ({
        ...view,
        connection: { ...view.connection, status: 'connected' },
        model: fromSnapshot(snapshot, idle)
      }))

      return created
    })
  )

  const client = yield* RpcTest.makeClient(ProjectRpcs).pipe(
    Effect.provide(
      ProjectRpcHandlers.pipe(
        Layer.provide(
          Layer.mergeAll(
            fake.layer,
            fakeRepos.layer,
            worktrees.layer,
            docker.layer,
            directories.layer,
            store
          )
        )
      )
    )
  )

  return { client, fake, fakeRepos, worktrees }
})

describe('ProjectRpcs', () => {
  it.effect('retires a Pi worktree through worktree-manage; refuses the primary checkout', () =>
    Effect.gen(function* () {
      const { client, worktrees } = yield* setUp

      // A repository without origin keeps the branch, saying why.
      expect(yield* client.RetireWorktree({ projectID: 'prj_vltra', directory: vltraPi })).toEqual({
        branch: { name: 'pi/thing', outcome: 'kept', reason: 'no origin remote to compare with' }
      })
      expect(yield* worktrees.retired).toEqual([{ primary: vltra, directory: vltraPi }])

      expect(
        yield* Effect.flip(client.RetireWorktree({ projectID: 'prj_vltra', directory: vltra }))
      ).toEqual(new ProjectRefused({ message: 'The primary checkout cannot be retired' }))
    }).pipe(Effect.scoped)
  )

  it.effect('deletes a branch only on this machine only while its tip is the one shown', () =>
    Effect.gen(function* () {
      const { client, fakeRepos } = yield* setUp

      yield* fakeRepos.setBranches(vltra, {
        defaultBranch: 'main',
        checkedOut: new Map([['main', vltra]]),
        leftovers: [
          {
            name: 'spike/parser',
            tip: 'a'.repeat(40),
            subject: 'Try',
            committedAt: 1,
            onGitHub: false,
            unique: 3
          }
        ]
      })

      const result = yield* client.DeleteBranches({
        repo: vltra,
        branches: [{ kind: 'local', name: 'spike/parser', tip: 'b'.repeat(40) }]
      })

      expect(result.branches).toEqual([
        { name: 'spike/parser', outcome: 'kept', reason: expect.any(String) }
      ])
      expect(yield* fakeRepos.deleted).toEqual([])

      yield* client.DeleteBranches({
        repo: vltra,
        branches: [{ kind: 'local', name: 'spike/parser', tip: 'a'.repeat(40) }]
      })

      expect(yield* fakeRepos.deleted).toEqual([{ primary: vltra, name: 'spike/parser' }])
    }).pipe(Effect.scoped)
  )

  it.effect('deletes an idle project; refuses a busy one with why', () =>
    Effect.gen(function* () {
      const { client, fake } = yield* setUp

      yield* client.DeleteProject({ project: 'prj_old' })

      expect(
        (yield* fake.calls).flatMap(call => (call.op === 'removeSession' ? [call.sessionID] : []))
      ).toEqual(['ses_old'])

      expect(yield* Effect.flip(client.DeleteProject({ project: 'prj_vltra' }))).toEqual(
        new ProjectRefused({ message: '1 session there is working or blocked' })
      )
    }).pipe(Effect.scoped)
  )
})
