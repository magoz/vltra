import { HoursRead } from '#domain/Vltra'
import type { MergedPulls, PromptsByProject, SessionStats, StatsReport } from '#domain/Vltra'
import { now } from '../../src/app/testing/Fixtures.ts'
import { statsActivity, sumStats } from '../../src/lib/data/vltra/stats.ts'
import { day, projects } from './workspace.ts'

// The 30-day preset starts at midnight UTC, including today up to the fixture clock.
const from = Math.floor(now / day) * day - 29 * day

const range = { from, to: now, timezone: 'UTC', unit: 'day' } satisfies Pick<
  StatsReport,
  'from' | 'to' | 'timezone' | 'unit'
>

const hour = day / 24

const hours = Array.from({ length: (now - from) / hour }, (_, i) => {
  const start = from + i * hour
  const date = new Date(start)
  const h = date.getUTCHours()
  const peak = (h >= 9 && h <= 12) || (h >= 15 && h <= 18)
  const volume = date.getUTCDay() === 0 ? 2 : peak ? 9 : 4
  const workload = 0.4 + (Math.floor(i / 24) ** 2 % 23) / 23

  return {
    start,
    prompts: h < 7 || h > 21 ? 0 : Math.floor(((volume * (i ** 3 % 101)) / 101) * workload)
  }
})

const days = Array.from({ length: 30 }, (_, i): SessionStats => {
  const start = from + i * day
  const prompts = hours.slice(i * 24, (i + 1) * 24).reduce((sum, h) => sum + h.prompts, 0)
  const steps = prompts * (6 + (i ** 2 % 11))
  const calls = steps + prompts * 2
  const failed = Math.floor(calls / 25)

  const tokens = {
    input: steps * 850,
    output: steps * 182,
    reasoning: steps * 120,
    cacheRead: steps * 9210,
    cacheWrite: 0
  }

  const toolTotals = { calls, failed, succeeded: calls - failed, unfinished: 0 }

  return {
    from: start,
    to: Math.min(now, start + day),
    prompts,
    steps,
    tokens,
    toolTotals,
    tools: [{ name: 'shell', ...toolTotals }],
    models: [{ model: 'openai/gpt-5.4', steps, tokens }]
  }
})

const buckets = days.map(
  ({ from: start, to: end, toolTotals: tools, steps, prompts, tokens, models }) => ({
    start,
    end,
    steps,
    prompts,
    tokens,
    tools,
    models
  })
)

const report: StatsReport = {
  ...range,
  buckets,
  totals: { ...sumStats(days), activity: statsActivity(buckets, 'day', 'UTC') },
  previous: { from: from - 30 * day, to: from, ...sumStats(days.slice(0, 25)) }
}

const byProject: PromptsByProject = {
  ...range,
  buckets,
  projects: projects.slice(0, 3).map((name, i) => ({
    projectID: `prj_${name}`,
    prompts: buckets.map(({ prompts }, j) =>
      Math.floor(prompts * (0.44 - i * 0.1 + 0.1 * Math.sin(j + 2 * i)))
    )
  }))
}

const github: MergedPulls = {
  from,
  to: now,
  previous: 38,
  pulls: days.flatMap(({ from: start, prompts }, i) =>
    Array.from({ length: Math.floor(prompts / (10 + (i % 9))) }, (_, j) => {
      const mergedAt = Math.min(now - hour, start + (9 + j * 2) * hour)

      return {
        repo: `demo/${projects[(i + j) % 4]}`,
        number: 20 + i * 10 + j,
        createdAt: mergedAt - ((i % 8) + 1) * hour,
        mergedAt
      }
    })
  )
}

export const stats = {
  '/api/vltra/stats': report,
  '/api/vltra/stats/hours': HoursRead.make({ from, to: now, timezone: 'UTC', hours }),
  '/api/vltra/stats/projects': byProject,
  '/api/vltra/stats/github': github
}
