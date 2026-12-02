import { describe, expect, it } from '@effect/vitest'
import { fromSnapshot, otherProjectID } from '@/lib/data/vltra/board'
import type { BoardRow, LiveVltra } from '@/lib/data/vltra/board'
import { fromSnapshot as modelFromSnapshot } from '@/lib/data/vltra/model'
import {
  buildProjectList,
  cleanupCandidates,
  cleanupHeadline,
  cleanupVerb,
  keptText,
  localBranches,
  oldBranches,
  defaultStage,
  doneRows,
  findProjects,
  homePath,
  listedProjects,
  matchesTitle,
  nowRows,
  placeOf,
  projectMeta,
  quietWindow,
  stageLines
} from '@/lib/data/vltra/projects-view'
import type { ProjectList, ProjectSummary } from '@/lib/data/vltra/projects-view'
import { buildSnapshot } from '@/lib/data/vltra/snapshot'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import type {
  LauncherList,
  LauncherWorktree,
  LeftoverBranch,
  PullRequest,
  SessionRecord,
  SessionTally
} from '@/lib/data/vltra/types'
import { emptySnapshot } from '@/lib/services/opencode/testing/fake-opencode'

const hour = 60 * 60 * 1000

const day = 24 * hour

const now = baseTime + 60 * day

const repos = '/home/me/dev/repos'

const vltra = `${repos}/vltra`

/** OpenCode's own worktree, which the launcher lists as `feat/x`. */
const featX = '/home/me/.local/share/opencode/worktree/vltra/feat-x'

/** A worktree only the sessions know (the launcher does not list it). */
const unlisted = '/home/me/.local/share/opencode/worktree/vltra/scratch'

const at = (name: string) => `${repos}/vltra-${name}`

const box = `${repos}/box`

const finished = (when: number) => ({ idle: when, outcome: 'succeeded' as const })

const handled = (when: number) => ({ ...finished(when), handled: when })

const sessions: ReadonlyArray<SessionRecord> = [
  sessionRecord('ses_ask', { created: now - hour }),
  sessionRecord('ses_run', { created: now - 2 * hour, directory: featX }),
  sessionRecord('ses_scratch', { created: now - 3 * hour, directory: unlisted }),
  sessionRecord('ses_done', finished(now - 4 * hour)),
  sessionRecord('ses_later', {
    ...finished(now - 5 * hour),
    directory: at('snooze'),
    snoozed: { idle: now - 5 * hour, until: now + day }
  }),
  sessionRecord('ses_old', { ...handled(now - 6 * hour), directory: at('merged') }),
  sessionRecord('ses_older', { ...handled(now - 9 * day), title: 'Port the Worker' }),
  sessionRecord('ses_box', { ...handled(now - 40 * day), projectID: 'prj_box', directory: box }),
  sessionRecord('ses_tmp', { ...finished(now - 2 * day), projectID: 'global', directory: '/tmp/x' })
]

const live: LiveVltra = fromSnapshot(
  buildSnapshot(
    modelFromSnapshot(
      {
        ...emptySnapshot,
        sessions,
        running: ['ses_run', 'ses_scratch'],
        permissions: [
          { id: 'per_1', sessionID: 'ses_ask', action: 'bash', resources: ['pnpm test'] }
        ],
        projects: [
          { id: 'prj_vltra', name: 'vltra', directory: vltra },
          { id: 'prj_box', name: 'box', directory: box },
          { id: 'global', directory: '/' }
        ],
        worktrees: [{ projectID: 'prj_vltra', directories: [featX, unlisted] }]
      },
      now - hour
    ),
    { connection: { status: 'connected', since: now, failures: 0 }, webUrl, now }
  )
)

const tally: SessionTally = { blocked: 0, working: 0, finished: 0, handled: 0 }

const worktree = (
  directory: string,
  branch: string | undefined,
  owner: 'dotfiles' | 'other',
  pr: PullRequest,
  activeAt?: number
): LauncherWorktree => {
  const base: LauncherWorktree = { directory, owner, pr, sessions: tally }
  const named = branch === undefined ? base : { ...base, branch }

  return activeAt === undefined ? named : { ...named, activeAt }
}

const list: LauncherList = {
  generatedAt: now,
  entries: [
    {
      kind: 'repo',
      name: 'vltra',
      directory: vltra,
      branch: 'main',
      projectID: 'prj_vltra',
      sessions: tally,
      lastActivity: now - hour,
      worktrees: [
        worktree(featX, 'feat/x', 'dotfiles', { state: 'open', number: 7 }),
        worktree(at('snooze'), 'feat/snooze', 'dotfiles', { state: 'none' }),
        worktree(at('review'), 'feat/review', 'other', { state: 'open', number: 8 }, now - day),
        worktree(at('idle'), 'feat/idle', 'dotfiles', { state: 'none' }, now - 2 * day),
        worktree(at('merged'), 'feat/merged', 'dotfiles', { state: 'merged', number: 5 }),
        worktree(at('closed'), 'feat/closed', 'dotfiles', { state: 'closed', number: 4 }),
        worktree(at('pi'), 'pi/thing', 'other', { state: 'merged', number: 3 }),
        worktree(at('detached'), undefined, 'other', { state: 'unknown' })
      ]
    },
    {
      kind: 'repo',
      name: 'box',
      directory: box,
      branch: 'main',
      projectID: 'prj_box',
      sessions: tally,
      worktrees: []
    },
    {
      kind: 'repo',
      name: 'anvil',
      directory: `${repos}/anvil`,
      sessions: tally,
      lastActivity: now - 3 * day,
      worktrees: [worktree(`${repos}/anvil-x`, 'feat/x', 'other', { state: 'none' })]
    },
    { kind: 'folder', name: 'subs', directory: '/home/me/subs', sessions: tally, worktrees: [] }
  ]
}

const projects = buildProjectList(live, list, now)

const named = (from: ProjectList, name: string): ProjectSummary => {
  const found = [...from.active, ...from.quiet].find(project => project.name === name)

  if (found === undefined) throw new Error(`no project ${name}`)

  return found
}

const vltraPage = named(projects, 'vltra')

const ids = (rows: ReadonlyArray<BoardRow>) => rows.map(item => item.row.id)

const names = (summaries: ReadonlyArray<ProjectSummary>) => summaries.map(item => item.name)

const metaText = (summary: ProjectSummary) =>
  projectMeta(summary)
    .map(part => (part.green ? `[${part.text}]` : part.text))
    .join(' · ')

describe('the project list', () => {
  it('joins sessions with the launcher: active by activity, Other last, quiet ones folded', () => {
    expect(names(projects.active)).toEqual(['vltra', 'anvil', 'Other'])
    // box: last active 40 days ago; subs: never.
    expect(names(projects.quiet)).toEqual(['box', 'subs'])
    expect(names(listedProjects(projects, false))).toEqual(['vltra', 'anvil', 'Other'])
    expect(names(listedProjects(projects, true))).toEqual([
      'vltra',
      'anvil',
      'Other',
      'box',
      'subs'
    ])
  })

  it('names projects by their sessions, else by the launcher (its project, else its folder)', () => {
    expect(vltraPage).toMatchObject({ id: 'prj_vltra', projectID: 'prj_vltra', filed: true })
    expect(named(projects, 'Other')).toMatchObject({ id: otherProjectID, other: true })
    expect(named(projects, 'anvil')).toMatchObject({
      id: `${repos}/anvil`,
      filed: false,
      projectID: undefined
    })
    expect(named(projects, 'subs').entry?.kind).toBe('folder')
  })

  it('keeps a project with something going on out of the fold, however old', () => {
    const old = buildProjectList(live, list, now + quietWindow)

    expect(names(old.active)).toEqual(['vltra', 'Other'])
    expect(names(old.quiet)).toEqual(['anvil', 'box', 'subs'])
  })

  it('without the launcher, lists the projects with sessions only', () => {
    const alone = buildProjectList(live, undefined, now)

    expect(names([...alone.active, ...alone.quiet])).toEqual(['vltra', 'Other', 'box'])
    // The worktrees its sessions run in still show (in progress).
    expect(named(alone, 'vltra').worktrees.map(line => [line.name, line.stage])).toEqual([
      ['feat-x', 'progress'],
      ['scratch', 'progress']
    ])
  })

  it('says what needs you, works, is in review and can go; else what there is', () => {
    expect(metaText(vltraPage)).toBe('[2 need you] · 2 working · 2 PRs · 3 to retire')
    expect(metaText(named(projects, 'Other'))).toBe('[1 needs you]')
    expect(metaText(named(projects, 'anvil'))).toBe('1 idle worktree')
    expect(metaText(named(projects, 'box'))).toBe('1 done')
    expect(metaText(named(projects, 'subs'))).toBe('folder')
  })

  it('finds projects by name, best first, quiet ones too', () => {
    expect(names(findProjects(projects, 'bo'))).toEqual(['box'])
    expect(names(findProjects(projects, 'vlt'))).toEqual(['vltra'])
    // A word start ranks above a match inside a word.
    expect(names(findProjects(projects, 'v'))).toEqual(['vltra', 'anvil'])
    expect(findProjects(projects, 'zzz')).toEqual([])
  })
})

describe('a project page', () => {
  it('Now: blocked, finished, working, then snoozed', () => {
    expect(ids(nowRows(vltraPage, now))).toEqual([
      'ses_ask',
      'ses_done',
      'ses_run',
      'ses_scratch',
      'ses_later'
    ])
  })

  it('Done: handled sessions, newest first', () => {
    expect(ids(doneRows(vltraPage))).toEqual(['ses_old', 'ses_older'])
  })

  it('puts each worktree in one stage; the primary checkout is none', () => {
    const stages = Object.fromEntries(
      vltraPage.worktrees.map(line => [line.name, line.stage] as const)
    )

    expect(stages).toEqual({
      'feat/x': 'progress',
      'feat/snooze': 'progress',
      scratch: 'progress',
      'feat/review': 'review',
      'feat/idle': 'idle',
      'vltra-detached': 'idle',
      'feat/merged': 'merged',
      'feat/closed': 'merged',
      'pi/thing': 'merged'
    })
    expect(vltraPage.counts.stages).toEqual({ progress: 3, review: 1, idle: 2, merged: 3 })
    expect(vltraPage.counts.openPrs).toBe(2)
  })

  it('counts sessions per worktree, snoozed apart, and orders by activity', () => {
    expect(
      stageLines(vltraPage, 'progress').map(line => [
        line.name,
        line.needYou,
        line.working,
        line.snoozed
      ])
    ).toEqual([
      ['feat/x', 0, 1, 0],
      ['scratch', 0, 1, 0],
      ['feat/snooze', 0, 0, 1]
    ])
    expect(stageLines(vltraPage, 'merged').map(line => line.name)).toEqual([
      'feat/merged',
      'feat/closed',
      'pi/thing'
    ])
  })

  it('opens on the first chip with any worktree', () => {
    expect(defaultStage(vltraPage.counts)).toBe('progress')
    expect(
      defaultStage({ ...vltraPage.counts, stages: { progress: 0, review: 0, idle: 4, merged: 2 } })
    ).toBe('idle')
    expect(
      defaultStage({ ...vltraPage.counts, stages: { progress: 0, review: 0, idle: 0, merged: 0 } })
    ).toBe('progress')
  })

  it("cleans up every merged or closed worktree on a branch, Vltra's and Pi's", () => {
    expect(cleanupCandidates(vltraPage).map(line => line.name)).toEqual([
      'feat/merged',
      'feat/closed',
      'pi/thing'
    ])
    expect(vltraPage.counts).toMatchObject({
      toRetire: 3,
      kept: { busy: 0, detached: 0, 'no-project': 0, unlisted: 0 }
    })
    expect(keptText(vltraPage.counts)).toBe('')
    // Busy is never a candidate: a working session keeps its worktree in progress.
    expect(stageLines(vltraPage, 'progress').find(line => line.name === 'feat/x')).toMatchObject({
      retirable: false
    })
    // Nor is a worktree whose session is snoozed: it still needs you, later.
    expect(
      stageLines(vltraPage, 'progress').find(line => line.name === 'feat/snooze')
    ).toMatchObject({ retirable: false })
    expect(stageLines(vltraPage, 'idle').find(line => line.name === 'feat/idle')).toMatchObject({
      retirable: true
    })
  })

  it('keeps detached worktrees and those of a project OpenCode never opened, and says why', () => {
    expect(
      stageLines(vltraPage, 'idle').find(line => line.name === 'vltra-detached')
    ).toMatchObject({ retirable: false, kept: 'detached' })
    expect(named(projects, 'anvil').worktrees[0]).toMatchObject({
      retirable: false,
      kept: 'no-project'
    })
    expect(
      keptText({
        ...vltraPage.counts,
        kept: { busy: 1, detached: 2, 'no-project': 0, unlisted: 0 }
      })
    ).toBe(' 3 stay: 1 busy, 2 detached.')
  })

  it('splits leftover branches: old ones (on GitHub) for Clean up, only-local ones apart', () => {
    const leftover = (name: string, onGitHub: LeftoverBranch['onGitHub']): LeftoverBranch => ({
      name,
      tip: 'a'.repeat(40),
      subject: name,
      committedAt: now - day,
      onGitHub
    })

    const withBranches = buildProjectList(
      live,
      {
        ...list,
        entries: list.entries.map(entry =>
          entry.kind === 'repo' && entry.name === 'vltra'
            ? {
                ...entry,
                branches: [
                  leftover('feat/a', true),
                  leftover('feat/b', true),
                  leftover('spike/c', false),
                  leftover('feat/d', 'unknown')
                ]
              }
            : entry
        )
      },
      now
    )

    const page = named(withBranches, 'vltra')

    expect(oldBranches(page).map(branch => branch.name)).toEqual(['feat/a', 'feat/b'])
    expect(localBranches(page).map(branch => branch.name)).toEqual(['spike/c'])
    // Still asking GitHub: neither, until it answers.
    expect(page.counts).toMatchObject({ oldBranches: 2, localBranches: 1 })
    expect(cleanupHeadline(page.counts)).toBe('3 merged or closed, 2 old branches.')
    expect(
      cleanupHeadline({
        ...page.counts,
        stages: { ...page.counts.stages, merged: 0 },
        oldBranches: 1
      })
    ).toBe('1 old branch.')
    expect(cleanupHeadline(vltraPage.counts)).toBe('3 merged or closed.')
    expect(named(withBranches, 'box').counts).toMatchObject({ oldBranches: 0, localBranches: 0 })
  })

  it('names what Clean up does: retire, delete, or both', () => {
    expect(cleanupVerb(3, 0)).toBe('Retire')
    expect(cleanupVerb(0, 2)).toBe('Delete')
    expect(cleanupVerb(3, 2)).toBe('Clean up')
  })

  it("names a row's place by its worktree's branch, Other's by the directory", () => {
    const run = vltraPage.rows.find(item => item.row.id === 'ses_run')
    const ask = vltraPage.rows.find(item => item.row.id === 'ses_ask')
    const tmp = named(projects, 'Other').rows[0]

    if (run === undefined || ask === undefined || tmp === undefined) throw new Error('rows')

    expect(placeOf(vltraPage, run)).toBe('feat/x')
    expect(placeOf(vltraPage, ask)).toBeUndefined()
    expect(placeOf(named(projects, 'Other'), tmp)).toBe('/tmp/x')
  })
})

describe('text helpers', () => {
  it('shortens home directories to ~', () => {
    expect(homePath('/home/magoz/dev/repos/o-o')).toBe('~/dev/repos/o-o')
    expect(homePath('/Users/me')).toBe('~')
    expect(homePath('/tmp/x')).toBe('/tmp/x')
    expect(homePath('/homes/x')).toBe('/homes/x')
  })

  it('matches titles holding every word, any case', () => {
    expect(matchesTitle('', 'Anything')).toBe(true)
    expect(matchesTitle('port work', 'Port the Worker')).toBe(true)
    expect(matchesTitle('port cron', 'Port the Worker')).toBe(false)
  })
})
