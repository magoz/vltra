import type {
  LauncherList,
  LauncherWorktree,
  LeftoverBranch,
  SessionTally,
  VltraRow,
  VltraSnapshot
} from '#domain/Vltra'
import { connected, noCounts, now, row, working } from '../../testing/Fixtures.ts'

// The Projects tab's scenario, as the Next app's tests have it (`app/testing/vltra-scenario.ts`):
// vltra with sessions in every state and three worktrees (one busy, one merged, a Pi one closed),
// box with one done session, anvil (no sessions), and Other's one done session.

const minute = 60_000

const hour = 60 * minute

const day = 24 * hour

export const vltra = '/home/me/dev/repos/vltra'

export const featX = '/home/me/.local/share/opencode/worktree/vltra/feat-x'

export const vltraDone = '/home/me/dev/repos/vltra-feat-done'

export const vltraPi = '/home/me/dev/repos/vltra-pi-thing'

export const vltraOld = '/home/me/dev/repos/vltra-feat-old'

export const idleA = '/home/me/dev/repos/vltra-mock-a'

export const idleB = '/home/me/dev/repos/vltra-mock-b'

export const box = '/home/me/dev/repos/box'

export const anvil = '/home/me/dev/repos/anvil'

const blocked = (id: string, title: string, at: number): VltraRow =>
  row(id, {
    title,
    state: 'blocked',
    ownState: 'blocked',
    idle: undefined,
    outcome: undefined,
    running: true,
    pending: { permissions: 1, forms: 0 },
    activeAt: at
  })

const finished = (id: string, title: string, at: number, failed = false): VltraRow =>
  row(id, { title, idle: at, activeAt: at, outcome: failed ? 'failed' : 'succeeded' })

const handled = (id: string, title: string, at: number, fields: Partial<VltraRow> = {}) =>
  row(id, {
    title,
    state: 'handled',
    ownState: 'handled',
    idle: at,
    handled: at,
    activeAt: at,
    ...fields
  })

const vltraRows: ReadonlyArray<VltraRow> = [
  blocked('ses_wait_new', 'Wait new', now - hour),
  blocked('ses_wait_old', 'Wait old', now - 3 * hour),
  finished('ses_done_new', 'Done new', now - 30 * minute),
  finished('ses_done_old', 'Done old', now - 5 * hour, true),
  working('ses_run', { title: 'Quiet run', activeAt: now - 15 * minute }),
  working('ses_busy', { title: 'Busy run', activeAt: now - minute }),
  handled('ses_handled', 'Handled one', now - 2 * hour),
  handled('ses_ancient', 'Ancient one', now - 30 * day)
]

const retry = working('ses_retry', {
  title: 'Retry run',
  directory: featX,
  activeAt: now - 3 * hour
})

/** The scenario's vltra: vltra (its checkout and `feat/x`), box, and the global project. */
export const projectsSnapshot = (): VltraSnapshot => ({
  generatedAt: now,
  connection: connected,
  counts: noCounts,
  projects: [
    {
      id: 'prj_vltra',
      name: 'vltra',
      directory: vltra,
      worktrees: [
        { directory: vltra, kind: 'root', rows: vltraRows },
        { directory: featX, kind: 'worktree', rows: [retry] }
      ]
    },
    {
      id: 'prj_box',
      name: 'box',
      directory: box,
      worktrees: [
        {
          directory: box,
          kind: 'root',
          rows: [
            handled('ses_box', 'Box route', now - 5 * hour, {
              projectID: 'prj_box',
              directory: box
            })
          ]
        }
      ]
    },
    {
      id: 'global',
      name: 'global',
      directory: '/',
      worktrees: [
        {
          directory: '/tmp/scratch',
          kind: 'root',
          rows: [
            handled('ses_tmp', 'Scratch', now - 10 * minute, {
              projectID: 'global',
              directory: '/tmp/scratch'
            })
          ]
        }
      ]
    }
  ],
  launches: []
})

const tally = (counts: Partial<SessionTally> = {}): SessionTally => ({
  blocked: 0,
  working: 0,
  finished: 0,
  handled: 0,
  ...counts
})

const worktree = (
  directory: string,
  branch: string,
  owner: LauncherWorktree['owner'],
  pr: LauncherWorktree['pr'],
  activeAt?: number
): LauncherWorktree => {
  const line: LauncherWorktree = { directory, branch, owner, pr, sessions: tally() }

  return activeAt === undefined ? line : { ...line, activeAt }
}

/**
 * The launcher's list: vltra with its busy worktree (`feat/x`, PR open), an idle merged one
 * (`feat/done`) and a Pi one (PR closed), then `extra`; box; anvil, which OpenCode never opened.
 */
export const projectsLauncher = (
  extra: ReadonlyArray<LauncherWorktree> = [],
  branches?: ReadonlyArray<LeftoverBranch>
): LauncherList => ({
  generatedAt: now,
  entries: [
    {
      kind: 'repo',
      name: 'vltra',
      directory: vltra,
      branch: 'main',
      projectID: 'prj_vltra',
      sessions: tally({ blocked: 2, working: 2, finished: 2, handled: 2 }),
      latestSession: 'ses_busy',
      activeAt: now - minute,
      lastActivity: now - minute,
      worktrees: [
        {
          ...worktree(featX, 'feat/x', 'dotfiles', {
            state: 'open',
            number: 7,
            url: 'https://github.com/o/vltra/pull/7',
            issues: [{ number: 4, url: 'https://github.com/o/vltra/issues/4' }]
          }),
          sessions: tally({ working: 1 }),
          latestSession: 'ses_retry',
          activeAt: now - 3 * hour
        },
        worktree(vltraDone, 'feat/done', 'dotfiles', {
          state: 'merged',
          number: 5,
          url: 'https://github.com/o/vltra/pull/5'
        }),
        worktree(vltraPi, 'pi/thing', 'other', {
          state: 'closed',
          number: 3,
          url: 'https://github.com/o/vltra/pull/3'
        }),
        ...extra
      ],
      branches
    },
    {
      kind: 'repo',
      name: 'box',
      directory: box,
      branch: 'main',
      projectID: 'prj_box',
      sessions: tally({ handled: 1 }),
      latestSession: 'ses_box',
      activeAt: now - 5 * hour,
      lastActivity: now - 5 * hour,
      worktrees: []
    },
    { kind: 'repo', name: 'anvil', directory: anvil, sessions: tally(), worktrees: [] }
  ]
})

/** A second worktree Vltra can retire (`feat/old`, its PR closed). */
export const featOld = worktree(
  vltraOld,
  'feat/old',
  'dotfiles',
  { state: 'closed', number: 2, url: 'https://github.com/o/vltra/pull/2' },
  now - 3 * day
)

/** Two idle worktrees (no PR, nothing running), the second Pi's. */
export const twoIdle = [
  worktree(idleA, 'mock/a', 'dotfiles', { state: 'none' }, now - 5 * day),
  worktree(idleB, 'mock/b', 'other', { state: 'none' }, now - 5 * day)
]

const leftover = (
  digit: string,
  name: string,
  onGitHub: LeftoverBranch['onGitHub'],
  age: number,
  subject: string,
  unique?: number
): LeftoverBranch => {
  const branch: LeftoverBranch = {
    name,
    tip: digit.repeat(40),
    subject,
    committedAt: now - age,
    onGitHub
  }

  return unique === undefined ? branch : { ...branch, unique }
}

/**
 * vltra's leftover branches: two on GitHub (Clean up's old branches), two only on this machine,
 * one still unknown (counted in neither).
 */
export const leftoverBranches: ReadonlyArray<LeftoverBranch> = [
  leftover('a', 'chore/old-a', true, 2 * day, 'Bump deps'),
  leftover('b', 'fix/merged-bb', true, 5 * day, 'Fix the header'),
  leftover('c', 'spike/parser', false, 3 * hour, 'Try a faster parser', 3),
  leftover('d', 'wip/notes', false, 9 * day, 'Notes', 1),
  leftover('e', 'feat/pending', 'unknown', day, 'Still asking GitHub')
]
