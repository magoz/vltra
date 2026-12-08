import { HoursRead } from '#domain/Vltra'
import type {
  MergedPulls,
  PromptsByProject,
  StatsHours,
  StatsReport,
  TokenCounts,
  VltraRow,
  VltraSnapshot
} from '#domain/Vltra'
import { connected, noCounts, now, row } from '../../testing/Fixtures.ts'

// The Stats tab's test data (the Next app's `stats-page.test.tsx`): two days of OpenCode's
// numbers up to the tests' now, prompts per hour, prompts by project, three merged PRs, and a
// vltra with sessions done in the range.

export const day = 24 * 60 * 60 * 1000

const hour = 60 * 60 * 1000

const tokens = (input: number, output: number, cacheRead: number): TokenCounts => ({
  input,
  output,
  reasoning: 0,
  cacheRead,
  cacheWrite: 0
})

export const report: StatsReport = {
  from: now - 2 * day,
  to: now,
  unit: 'day',
  timezone: 'UTC',
  totals: {
    prompts: 806,
    steps: 15_661,
    tokens: tokens(1000, 11_000, 4_000_000),
    activity: { unit: 'day', active: 2, streak: 2 },
    toolTotals: { calls: 200, succeeded: 180, failed: 20, unfinished: 0 },
    tools: [{ name: 'shell', calls: 150, succeeded: 140, failed: 10, unfinished: 0 }],
    models: [
      { model: 'anthropic/claude#high', steps: 15_661, tokens: tokens(1000, 11_000, 4_000_000) }
    ]
  },
  buckets: [0, 1].map(index => ({
    start: now - (2 - index) * day,
    end: now - (1 - index) * day,
    prompts: 403,
    steps: 7830,
    tokens: tokens(500, 5500, 2_000_000),
    tools: { calls: 100, succeeded: 90, failed: 10, unfinished: 0 },
    models: []
  }))
}

/** Prompts on a Tuesday 14:00 UTC, 7 of them. */
export const hours: StatsHours = HoursRead.make({
  from: report.from,
  to: report.to,
  timezone: 'UTC',
  hours: [{ start: Date.UTC(2026, 11, 1, 14), prompts: 7 }]
})

/** Prompts per day by project: vltra and box, the rest unlisted. */
export const projects: PromptsByProject = {
  from: report.from,
  to: report.to,
  unit: 'day',
  timezone: 'UTC',
  buckets: report.buckets.map(bucket => ({
    start: bucket.start,
    end: bucket.end,
    prompts: bucket.prompts
  })),
  projects: [
    { projectID: 'prj_vltra', prompts: [300, 200] },
    { projectID: 'prj_box', prompts: [100, 3] }
  ]
}

/** Three PRs merged: two in vltra on the first day (one opened 2h before), one in 10x the next. */
export const merged: MergedPulls = {
  from: report.from,
  to: report.to,
  previous: 2,
  pulls: [
    { repo: 'magoz/vltra', number: 1, createdAt: now - 2 * day, mergedAt: now - 2 * day + 600_000 },
    {
      repo: 'magoz/vltra',
      number: 2,
      createdAt: now - 2 * day,
      mergedAt: now - 2 * day + 7_200_000
    },
    { repo: 'shhhlabs/10x', number: 3, createdAt: now - day, mergedAt: now - day + 600_000 }
  ]
}

/** A session marked done, its latest run ended `ago` before now. */
export const doneRow = (id: string, ago: number, fields: Partial<VltraRow> = {}): VltraRow =>
  row(id, {
    idle: now - ago,
    created: now - ago - hour,
    handled: now - ago,
    ownState: 'handled',
    state: 'handled',
    activeAt: now - ago,
    ...fields
  })

const boxDirectory = '/home/me/dev/repos/box'

/** Two projects: vltra (one session needing me, two done) and box (one done). */
export const statsSnapshot = (): VltraSnapshot => {
  const vltraDirectory = row('ses_a').directory

  return {
    generatedAt: now,
    connection: connected,
    counts: noCounts,
    projects: [
      {
        id: 'prj_vltra',
        name: 'vltra',
        directory: vltraDirectory,
        worktrees: [
          {
            directory: vltraDirectory,
            kind: 'root',
            rows: [row('ses_a'), doneRow('ses_done1', hour), doneRow('ses_done2', 3 * hour)]
          }
        ]
      },
      {
        id: 'prj_box',
        name: 'box',
        directory: boxDirectory,
        worktrees: [
          {
            directory: boxDirectory,
            kind: 'root',
            rows: [doneRow('ses_done3', day, { projectID: 'prj_box', directory: boxDirectory })]
          }
        ]
      }
    ],
    launches: []
  }
}
