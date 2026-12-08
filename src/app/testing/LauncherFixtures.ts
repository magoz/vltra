import type { LauncherList, SessionTally } from '#domain/Vltra'
import { now } from './Fixtures.ts'

// The launcher's list as the Next app's tests have it (`app/testing/vltra-scenario.ts`): vltra
// with three worktrees (one Pi's), box, anvil, and a plain folder.

const minute = 60_000

const hour = 60 * minute

const tally = (counts: Partial<SessionTally> = {}): SessionTally => ({
  blocked: 0,
  working: 0,
  finished: 0,
  handled: 0,
  ...counts
})

export const vltraRepo = '/home/me/dev/repos/vltra'

export const boxRepo = '/home/me/dev/repos/box'

export const scratch = '/home/me/scratch'

export const launcherList = (): LauncherList => ({
  generatedAt: now,
  entries: [
    {
      kind: 'repo',
      name: 'vltra',
      directory: vltraRepo,
      branch: 'main',
      projectID: 'prj_vltra',
      sessions: tally({ blocked: 2, working: 2, finished: 2, handled: 2 }),
      latestSession: 'ses_busy',
      activeAt: now - minute,
      lastActivity: now - minute,
      worktrees: [
        {
          directory: `${vltraRepo}-feat-x`,
          branch: 'feat/x',
          owner: 'dotfiles',
          pr: { state: 'open', number: 7, url: 'https://github.com/o/vltra/pull/7' },
          sessions: tally({ working: 1 }),
          latestSession: 'ses_retry',
          activeAt: now - 3 * hour
        },
        {
          directory: `${vltraRepo}-feat-done`,
          branch: 'feat/done',
          owner: 'dotfiles',
          pr: { state: 'merged', number: 5, url: 'https://github.com/o/vltra/pull/5' },
          sessions: tally()
        },
        {
          directory: `${vltraRepo}-pi-thing`,
          branch: 'pi/thing',
          owner: 'other',
          pr: { state: 'closed', number: 3, url: 'https://github.com/o/vltra/pull/3' },
          sessions: tally()
        }
      ]
    },
    {
      kind: 'repo',
      name: 'box',
      directory: boxRepo,
      branch: 'main',
      projectID: 'prj_box',
      sessions: tally({ handled: 1 }),
      latestSession: 'ses_box',
      activeAt: now - 5 * hour,
      lastActivity: now - 5 * hour,
      worktrees: []
    },
    { kind: 'folder', name: 'scratch', directory: scratch, sessions: tally(), worktrees: [] }
  ]
})
