import { now, row, working, connected } from '../../src/app/testing/Fixtures.ts'
import { countRows } from '../../src/domain/SessionState.ts'
import type {
  LauncherList,
  LauncherWorktree,
  VltraProject,
  VltraRow,
  VltraSnapshot,
  VltraWorktree
} from '#domain/Vltra'

export const minute = 60_000

export const day = 1440 * minute

export const projects = ['atlas', 'orbit', 'dispatch', 'folio', 'relay', 'tide', 'paper', 'studio']

const root = (name: string) => `/home/demo/code/${name}`

const task = (
  name: string,
  branch: string,
  title: string,
  age: number,
  state: VltraRow['state'],
  pr?: number
) => {
  const activeAt = now - age * minute
  const fields = { title, projectID: `prj_${name}`, directory: `${root(name)}-${branch}`, activeAt }
  const id = `ses_${branch.replaceAll('-', '')}`

  const session = (): VltraRow => {
    switch (state) {
      case 'working':
        return working(id, { ...fields, activityAt: activeAt })
      case 'blocked':
        return working(id, {
          ...fields,
          state,
          ownState: state,
          pending: { forms: 1, permissions: 0 }
        })
      case 'finished':
        return row(id, { ...fields, idle: activeAt, viewed: activeAt })
      case 'handled':
        return row(id, {
          ...fields,
          state,
          ownState: state,
          created: activeAt - 25 * minute,
          idle: activeAt,
          handled: activeAt
        })
    }
  }

  const item = session()

  const entry: LauncherWorktree = {
    directory: fields.directory,
    branch,
    owner: 'dotfiles',
    activeAt,
    sessions: countRows([item], now),
    latestSession: id,
    pr:
      pr === undefined
        ? { state: 'none' }
        : {
            state: state === 'handled' ? 'merged' : 'open',
            number: pr,
            url: `https://example.invalid/${name}/pull/${pr}`
          }
  }

  return { name, entry, session: item }
}

const offline = task('atlas', 'offline-maps', 'Save maps for offline use', 3, 'finished', 184)

export const maps = offline.session

export const tasks = [
  task('orbit', 'calendar-sync', 'Resolve recurring event conflicts', 1, 'blocked'),
  offline,
  task('dispatch', 'webhook-retries', 'Retry failed deliveries with backoff', 8, 'finished', 76),
  task('folio', 'image-sizes', 'Serve smaller images on mobile', 14, 'finished', 52),
  task('atlas', 'route-preview', 'Show elevation on the route preview', 24, 'finished', 181),
  task('relay', 'import-logs', 'Explain skipped rows after import', 42, 'finished'),
  task('atlas', 'trail-search', 'Rank nearby trails first', 0, 'working'),
  task('orbit', 'time-zones', 'Keep local time across DST changes', 1, 'working', 92),
  task('tide', 'csv-export', 'Stream large exports', 2, 'working'),
  task('atlas', 'gpx-import', 'Preserve waypoints in GPX files', 125, 'handled', 176),
  task('atlas', 'map-legend', 'Label contour intervals', 198, 'handled', 171),
  task('atlas', 'trail-colors', 'Improve trail contrast in dark mode', 320, 'handled', 168)
]

// Vary activity over the year so the calendar, project totals and Done chart share one history.
const history = Array.from({ length: 365 }, (_, i) => {
  const runs = (i * 13 + i * i * 7) % 17

  return Array.from({ length: i % 7 === 1 ? 0 : runs }, (_, j) => {
    const name = projects[(i + j) % (j % 4 === 3 ? projects.length : 3)] ?? 'atlas'
    const at = now - i * day - (4 + j) * 22 * minute

    return row(`ses_history${i}_${j}`, {
      projectID: `prj_${name}`,
      directory: root(name),
      title: 'Update installation notes',
      created: at - 17 * minute,
      idle: at,
      activeAt: at,
      handled: at,
      ownState: 'handled',
      state: 'handled'
    })
  })
}).flat()

const groups = projects.map(name => {
  const linked = tasks.filter(task => task.name === name)
  const directory = root(name)
  const rows = history.filter(session => session.directory === directory)

  const project: VltraProject = {
    id: `prj_${name}`,
    name,
    directory,
    worktrees: [
      { kind: 'root', directory, rows },
      ...linked.map(({ session }): VltraWorktree => ({
        kind: 'worktree',
        directory: session.directory,
        rows: [session]
      }))
    ]
  }

  return { project, entries: linked.map(task => task.entry), sessions: countRows(rows, now) }
})

export const snapshot: VltraSnapshot = {
  generatedAt: now,
  connection: { ...connected, version: '2.6.4' },
  launches: [],
  counts: countRows([...history, ...tasks.map(task => task.session)], now),
  projects: groups.map(group => group.project)
}

export const launcher: LauncherList = {
  generatedAt: now,
  entries: groups.map(({ project, entries, sessions }) => ({
    kind: 'repo',
    name: project.name,
    directory: project.directory,
    projectID: project.id,
    branch: 'main',
    sessions,
    worktrees: entries
  }))
}
