import { describe, expect, it } from '@effect/vitest'
import {
  applyChange,
  agentsSections,
  boardRow,
  buildAgentsList,
  buildNeedsMe,
  buildProjectCards,
  cardSections,
  fromSnapshot,
  handledWindow,
  needsMeOrder,
  nextNeedsMe,
  otherProjectID,
  projectName,
  withOverrides,
  worktreeLabel
} from '@/lib/data/vltra/board'
import type { AgentsList, BoardRow, LiveVltra } from '@/lib/data/vltra/board'
import { worktreeAt } from '@/lib/data/vltra/checkouts'
import { fromSnapshot as modelFromSnapshot } from '@/lib/data/vltra/model'
import type { OpenCodeSnapshot } from '@/lib/data/vltra/model'
import { buildSnapshot } from '@/lib/data/vltra/snapshot'
import { countRows, quietAfter } from '@/lib/data/vltra/state'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import type {
  VltraConnection,
  VltraRow,
  Launch,
  LauncherEntry,
  LauncherList,
  PullRequest,
  SessionRecord
} from '@/lib/data/vltra/types'
import { emptySnapshot } from '@/lib/services/opencode/testing/fake-opencode'

const connection: VltraConnection = { status: 'connected', since: baseTime, failures: 0 }

const hour = 60 * 60 * 1000

const now = baseTime + 30 * hour

const vltra = '/home/me/dev/repos/vltra'

const worktree = '/home/me/.local/share/opencode/worktree/vltra/feat-panel'

const box = '/home/me/dev/repos/box'

const liveOf = (
  sessions: ReadonlyArray<SessionRecord>,
  extra: Partial<OpenCodeSnapshot> = {},
  connectedAt = now - 60_000
): LiveVltra =>
  fromSnapshot(
    buildSnapshot(
      modelFromSnapshot(
        {
          ...emptySnapshot,
          sessions,
          projects: [
            { id: 'prj_vltra', name: 'vltra', directory: vltra },
            { id: 'prj_box', name: 'box', directory: box },
            { id: 'global', directory: '/' }
          ],
          worktrees: [{ projectID: 'prj_vltra', directories: [worktree] }],
          ...extra
        },
        connectedAt
      ),
      { connection, webUrl, now }
    )
  )

const finished = (at: number) => ({ idle: at, outcome: 'succeeded' as const })

const handled = (at: number) => ({ ...finished(at), handled: at })

const ids = (rows: ReadonlyArray<BoardRow>) => rows.map(item => item.row.id)

const sessions = [
  sessionRecord('ses_wait_short', { created: now - hour }),
  sessionRecord('ses_wait_long', { created: now - 3 * hour, directory: worktree }),
  sessionRecord('ses_run', { created: now - 2 * hour, directory: worktree }),
  sessionRecord('ses_fail', { ...finished(now - 3 * hour), outcome: 'failed' }),
  sessionRecord('ses_done_old', finished(now - 50 * hour)),
  sessionRecord('ses_done', finished(now - 4 * hour)),
  sessionRecord('ses_handled_recent', handled(now - 5 * hour)),
  sessionRecord('ses_handled_wt', { ...handled(now - 6 * hour), directory: worktree }),
  sessionRecord('ses_handled_old', handled(now - 25 * 24 * hour)),
  sessionRecord('ses_box', { ...handled(now - 10 * hour), projectID: 'prj_box', directory: box }),
  sessionRecord('ses_tmp', { ...finished(now), projectID: 'global', directory: '/tmp/scratch' })
]

const live = liveOf(sessions, {
  running: ['ses_run'],
  permissions: [
    { id: 'per_1', sessionID: 'ses_wait_short', action: 'bash', resources: ['pnpm test'] },
    { id: 'per_2', sessionID: 'ses_wait_long', action: 'edit', resources: ['README.md'] }
  ]
})

const agents = buildAgentsList(live, now, undefined)

const sectionIDs = (list: AgentsList) => ({
  needsYou: ids(list.needsYou),
  ...Object.fromEntries(agentsSections.map(section => [section, ids(list.sections[section])]))
})

describe('agents list', () => {
  it('puts every root session in its section: Need you is blocked, then finished', () => {
    expect(sectionIDs(agents)).toEqual({
      needsYou: [
        'ses_wait_short',
        'ses_wait_long',
        'ses_tmp',
        'ses_fail',
        'ses_done',
        'ses_done_old'
      ],
      working: ['ses_run'],
      snoozed: [],
      handled: ['ses_handled_recent', 'ses_handled_wt', 'ses_box']
    })
  })

  it('shows handled sessions active in the last 24h, newest first, and counts the rest', () => {
    const recent = buildAgentsList(
      liveOf([
        sessionRecord('ses_edge', handled(now - handledWindow)),
        sessionRecord('ses_past', handled(now - handledWindow - 1)),
        sessionRecord('ses_new', handled(now - hour)),
        sessionRecord('ses_ancient', handled(now - 90 * 24 * hour))
      ]),
      now,
      undefined
    )

    expect(ids(recent.sections.handled)).toEqual(['ses_new', 'ses_edge'])
    expect(recent.olderHandled).toBe(2)
  })

  it('puts stuck working sessions first, then the latest active first, whenever created', () => {
    const started = liveOf(
      [
        sessionRecord('ses_old', { created: now - 3 * hour }),
        sessionRecord('ses_new', { created: now - hour }),
        sessionRecord('ses_oldest', { created: now - 5 * hour })
      ],
      { running: ['ses_old', 'ses_new', 'ses_oldest'] }
    )

    // Latest activity: oldest (1m ago), then old (2m), then new (9m).
    const activeAt = new Map([
      ['ses_oldest', now - 60_000],
      ['ses_old', now - 2 * 60_000],
      ['ses_new', now - 9 * 60_000]
    ])

    const running: LiveVltra = {
      ...started,
      rows: new Map(
        Array.from(started.rows, ([id, row]) => [id, { ...row, activeAt: activeAt.get(id) ?? 0 }])
      )
    }

    expect(ids(buildAgentsList(running, now, undefined).sections.working)).toEqual([
      'ses_oldest',
      'ses_old',
      'ses_new'
    ])

    const quietest = running.rows.get('ses_new')

    if (quietest === undefined) throw new Error('missing ses_new')

    // A retry makes the least active one stuck: it comes first.
    const stuck: LiveVltra = {
      ...running,
      rows: new Map(running.rows).set('ses_new', {
        ...quietest,
        retry: { attempt: 2, at: now, message: 'rate limited' }
      })
    }

    expect(ids(buildAgentsList(stuck, now, undefined).sections.working)).toEqual([
      'ses_new',
      'ses_oldest',
      'ses_old'
    ])
  })

  it('narrows every section, and the older-handled count, to one project', () => {
    const vltraOnly = buildAgentsList(live, now, 'prj_vltra')

    expect(sectionIDs(vltraOnly)).toEqual({
      needsYou: ['ses_wait_short', 'ses_wait_long', 'ses_fail', 'ses_done', 'ses_done_old'],
      working: ['ses_run'],
      snoozed: [],
      handled: ['ses_handled_recent', 'ses_handled_wt']
    })
    expect(vltraOnly.olderHandled).toBe(1)
    expect(sectionIDs(buildAgentsList(live, now, 'prj_box'))).toMatchObject({
      needsYou: [],
      handled: ['ses_box']
    })
    expect(buildAgentsList(live, now, 'prj_box').olderHandled).toBe(0)
  })

  it("files OpenCode's global project under Other", () => {
    expect(sectionIDs(buildAgentsList(live, now, otherProjectID))).toEqual({
      needsYou: ['ses_tmp'],
      working: [],
      snoozed: [],
      handled: []
    })
    expect(sectionIDs(buildAgentsList(live, now, 'global')).needsYou).toEqual([])
    expect(projectName(live, otherProjectID)).toBe('Other')
    expect(projectName(live, 'prj_box')).toBe('box')
  })
})

describe('needs me', () => {
  it('lists blocked (newest wait first), then finished (newest first), nothing else', () => {
    const needsMe = buildNeedsMe(live, undefined, now)

    expect(ids(needsMe.blocked)).toEqual(['ses_wait_short', 'ses_wait_long'])
    expect(ids(needsMe.finished)).toEqual(['ses_tmp', 'ses_fail', 'ses_done', 'ses_done_old'])
    expect(ids(needsMeOrder(needsMe))).toEqual([
      'ses_wait_short',
      'ses_wait_long',
      'ses_tmp',
      'ses_fail',
      'ses_done',
      'ses_done_old'
    ])
    // The Agents list is the same list.
    expect(agents.needsYou).toEqual(needsMeOrder(needsMe))
  })

  it('narrows to one project', () => {
    expect(ids(needsMeOrder(buildNeedsMe(live, 'prj_vltra', now)))).toEqual([
      'ses_wait_short',
      'ses_wait_long',
      'ses_fail',
      'ses_done',
      'ses_done_old'
    ])
    expect(ids(needsMeOrder(buildNeedsMe(live, otherProjectID, now)))).toEqual(['ses_tmp'])
    expect(ids(needsMeOrder(buildNeedsMe(live, 'prj_box', now)))).toEqual([])
  })

  it('opens the next session after a handled one, else the one before, else nothing', () => {
    const list = needsMeOrder(buildNeedsMe(live, undefined, now))
    const next = (id: string, from = list) => nextNeedsMe(from, id)?.row.id

    expect(next('ses_tmp')).toBe('ses_fail')
    expect(next('ses_fail')).toBe('ses_done')
    // From the last blocked session on to the first finished one.
    expect(next('ses_wait_long')).toBe('ses_tmp')
    // The last one: the one before it.
    expect(next('ses_done_old')).toBe('ses_done')
    // Not in the list (opened from elsewhere): the first.
    expect(next('ses_run')).toBe('ses_wait_short')

    const only = list.filter(item => item.row.id === 'ses_tmp')

    expect(next('ses_tmp', only)).toBeUndefined()
    expect(next('ses_run', [])).toBeUndefined()
  })
})

describe('counts', () => {
  const rowsOf = (vltra: LiveVltra) => Array.from(vltra.rows.values())

  it('counts needs me, working and stuck', () => {
    expect(countRows(rowsOf(live), now)).toEqual({
      blocked: 2,
      finished: 4,
      snoozed: 0,
      working: 1,
      stuck: 0,
      waiting: 0,
      subagents: 0,
      handled: 4
    })
  })

  it('counts a working session quiet for the threshold as stuck', () => {
    const quiet = liveOf(sessions, { running: ['ses_run'] }, now - quietAfter)

    expect(countRows(rowsOf(quiet), now).stuck).toBe(1)
    expect(countRows(rowsOf(quiet), now - 1).stuck).toBe(0)
  })
})

describe('project cards', () => {
  const cards = buildProjectCards(live)

  it('groups every session, no time limit, by project; worktrees list needs-me and working', () => {
    expect(
      cards.map(card => ({
        name: card.name,
        needMe: card.needMe,
        working: card.working,
        sections: card.sections.map(section => [section.name, ids(section.rows)]),
        handled: ids(card.handled)
      }))
    ).toEqual([
      {
        name: 'vltra',
        needMe: 5,
        working: 1,
        sections: [
          ['feat-panel', ['ses_wait_long', 'ses_run']],
          ['vltra', ['ses_wait_short', 'ses_fail', 'ses_done', 'ses_done_old']]
        ],
        handled: ['ses_handled_recent', 'ses_handled_wt', 'ses_handled_old']
      },
      { name: 'box', needMe: 0, working: 0, sections: [], handled: ['ses_box'] },
      { name: 'Other', needMe: 1, working: 0, sections: [['Other', ['ses_tmp']]], handled: [] }
    ])
  })

  it("puts OpenCode's global project last as Other, even when it is the most recent", () => {
    expect(cards.at(-1)).toMatchObject({ id: otherProjectID, name: 'Other', other: true })
    expect(cards.filter(card => card.other)).toHaveLength(1)
  })

  it('orders cards by latest activity, handled sessions included', () => {
    const newer = buildProjectCards(
      liveOf([
        sessionRecord('ses_vltra', handled(now - 2 * hour)),
        sessionRecord('ses_box', { ...handled(now - hour), projectID: 'prj_box', directory: box }),
        sessionRecord('ses_tmp', { ...handled(now), projectID: 'global', directory: '/tmp/x' })
      ])
    )

    expect(newer.map(card => [card.id, card.name])).toEqual([
      ['prj_box', 'box'],
      ['prj_vltra', 'vltra'],
      [otherProjectID, 'Other']
    ])
  })

  it('folds handled sessions newest first, with no time limit', () => {
    const fold = cards[0]?.handled ?? []

    expect(fold.map(item => [item.row.id, item.worktree])).toEqual([
      ['ses_handled_recent', undefined],
      ['ses_handled_wt', 'feat-panel'],
      ['ses_handled_old', undefined]
    ])
  })
})

describe('card sections with the launcher', () => {
  const tally = { blocked: 0, working: 0, finished: 0, handled: 0 }

  const entry: LauncherEntry = {
    kind: 'repo',
    name: 'vltra',
    directory: vltra,
    projectID: 'prj_vltra',
    sessions: tally,
    worktrees: [
      {
        directory: worktree,
        branch: 'feat/panel',
        owner: 'dotfiles',
        pr: { state: 'none' },
        sessions: tally
      },
      {
        directory: `${vltra}-feat-done`,
        branch: 'feat/done',
        owner: 'dotfiles',
        pr: { state: 'merged', number: 5 },
        sessions: tally
      },
      { directory: `${vltra}-detached`, owner: 'other', pr: { state: 'unknown' }, sessions: tally }
    ]
  }

  it("attaches each section's worktree and adds the other branch worktrees without sessions", () => {
    const card = buildProjectCards(live)[0]

    if (card === undefined) throw new Error('missing vltra card')

    expect(
      cardSections(card, entry).map(section => [
        section.name,
        section.worktree?.branch,
        ids(section.rows).length
      ])
    ).toEqual([
      ['feat-panel', 'feat/panel', 2],
      ['vltra', undefined, 4],
      ['feat/done', 'feat/done', 0]
    ])
    expect(cardSections(card, undefined).map(section => section.worktree)).toEqual([
      undefined,
      undefined
    ])
  })
})

describe('optimistic overrides', () => {
  const done = live.rows.get('ses_done')

  if (done === undefined) throw new Error('missing ses_done')

  it('shows a row handled until the server sends anything new for it', () => {
    const optimistic = withOverrides(
      live,
      new Map([['ses_done', { base: done, target: 'handled' }]])
    )

    expect(optimistic.rows.get('ses_done')).toMatchObject({ state: 'handled', handled: done.idle })
    expect(ids(buildAgentsList(optimistic, now, undefined).needsYou)).not.toContain('ses_done')
    expect(ids(buildAgentsList(optimistic, now, undefined).sections.handled)).toContain('ses_done')

    const { live: updated } = applyChange(live, {
      initial: false,
      connection,
      counts: countRows(Array.from(live.rows.values()), now),
      rows: [{ ...done, title: 'renamed' }],
      removed: []
    })

    expect(
      withOverrides(updated, new Map([['ses_done', { base: done, target: 'handled' }]])).rows.get(
        'ses_done'
      )?.state
    ).toBe('finished')
  })

  it('shows a reopened row finished again', () => {
    const recent = live.rows.get('ses_handled_recent')

    if (recent === undefined) throw new Error('missing ses_handled_recent')

    const reopened = withOverrides(
      live,
      new Map([['ses_handled_recent', { base: recent, target: 'finished' }]])
    ).rows.get('ses_handled_recent')

    expect(reopened?.state).toBe('finished')
    expect(reopened?.handled).toBeUndefined()
  })

  it('leaves blocked and working rows alone', () => {
    const running = live.rows.get('ses_run')

    if (running === undefined) throw new Error('missing ses_run')

    expect(
      withOverrides(live, new Map([['ses_run', { base: running, target: 'handled' }]])).rows.get(
        'ses_run'
      )?.state
    ).toBe('working')
  })
})

describe('worktree labels', () => {
  it('omits the project checkout, names worktrees and subdirectories', () => {
    expect(worktreeLabel(live, { projectID: 'prj_vltra', directory: vltra })).toBeUndefined()
    expect(worktreeLabel(live, { projectID: 'prj_vltra', directory: worktree })).toBe('feat-panel')

    const withSubdirectory = liveOf([
      sessionRecord('ses_sub', { directory: `${vltra}/packages/ui` })
    ])

    expect(
      worktreeLabel(withSubdirectory, { projectID: 'prj_vltra', directory: `${vltra}/packages/ui` })
    ).toBe('packages/ui')
  })

  it("drops the repository's name a sibling worktree folder repeats", () => {
    expect(
      worktreeLabel(live, {
        projectID: 'prj_vltra',
        directory: '/home/me/dev/repos/vltra-feat-x'
      })
    ).toBe('feat-x')
    // Only a real prefix: a folder that merely starts with the name keeps it all.
    expect(
      worktreeLabel(live, { projectID: 'prj_vltra', directory: '/home/me/dev/repos/vltrawood' })
    ).toBe('vltrawood')
  })
})

describe('worktree lookup', () => {
  const pr: PullRequest = { state: 'open', number: 3, url: 'https://github.com/o/vltra/pull/3' }

  const list: LauncherList = {
    generatedAt: baseTime,
    entries: [
      {
        kind: 'repo',
        name: 'vltra',
        directory: vltra,
        sessions: { blocked: 0, working: 0, finished: 0, handled: 0 },
        worktrees: [
          {
            directory: worktree,
            branch: 'feat/panel',
            owner: 'dotfiles',
            pr,
            sessions: { blocked: 0, working: 0, finished: 0, handled: 0 }
          }
        ]
      }
    ]
  }

  it('finds the worktree a session runs in (or below), none for the primary or before load', () => {
    expect(worktreeAt(list, worktree)?.pr).toEqual(pr)
    expect(worktreeAt(list, `${worktree}/packages/ui`)?.branch).toBe('feat/panel')
    expect(worktreeAt(list, vltra)).toBeUndefined()
    expect(worktreeAt(undefined, worktree)).toBeUndefined()
  })
})

describe('row names', () => {
  it("names sessions of OpenCode's global project by their directory", () => {
    const row = live.rows.get('ses_tmp')

    if (row === undefined) throw new Error('missing ses_tmp')

    expect(boardRow(live, row)).toMatchObject({ project: 'scratch', worktree: undefined })
  })
})

describe('live changes', () => {
  it('upserts changed rows and removes deleted ones', () => {
    const running = live.rows.get('ses_run')

    if (running === undefined) throw new Error('missing ses_run')

    const changed: VltraRow = { ...running, state: 'finished', running: false }

    const { live: next, stale } = applyChange(live, {
      initial: false,
      connection: { ...connection, status: 'disconnected' },
      counts: countRows(Array.from(live.rows.values()), now),
      rows: [changed],
      removed: ['ses_done_old']
    })

    expect(stale).toBe(false)
    expect(next.connection.status).toBe('disconnected')
    expect(next.rows.get('ses_run')?.state).toBe('finished')
    expect(next.rows.has('ses_done_old')).toBe(false)
  })

  it('replaces the launches when a change carries them, else keeps them', () => {
    const started: Launch = {
      id: 'launch-1',
      repo: vltra,
      repoName: 'vltra',
      branch: 'feat/x',
      task: 'x',
      status: 'provisioning',
      startedAt: now,
      updatedAt: now
    }

    const change = {
      initial: false,
      connection,
      counts: countRows(Array.from(live.rows.values()), now),
      rows: [],
      removed: []
    }

    const { live: withLaunch } = applyChange(live, { ...change, launches: [started] })

    expect(live.launches).toEqual([])
    expect(withLaunch.launches).toEqual([started])
    expect(applyChange(withLaunch, change).live.launches).toEqual([started])
    expect(applyChange(withLaunch, { ...change, launches: [] }).live.launches).toEqual([])
  })

  it('flags rows of unknown projects so the snapshot is reloaded', () => {
    const row = live.rows.get('ses_done')

    if (row === undefined) throw new Error('missing ses_done')

    const { stale } = applyChange(live, {
      initial: false,
      connection,
      counts: countRows(Array.from(live.rows.values()), now),
      rows: [{ ...row, id: 'ses_new', projectID: 'prj_new' }],
      removed: []
    })

    expect(stale).toBe(true)
  })
})
