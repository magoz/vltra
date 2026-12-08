import type {
  VltraChange,
  VltraConnection,
  VltraCounts,
  VltraRow,
  VltraSnapshot
} from '#domain/Vltra'

/** The tests' now: 2026-12-07 12:00 UTC. */
export const now = Date.UTC(2026, 11, 7, 12)

const minute = 60_000

export const connected: VltraConnection = {
  status: 'connected',
  since: now - 60 * minute,
  failures: 0,
  version: '2.2.6'
}

export const projectID = 'prj_vltra'

export const directory = '/home/me/dev/repos/vltra'

/** A root row: finished (needs me) unless `fields` say otherwise. */
export const row = (id: string, fields: Partial<VltraRow> = {}): VltraRow => ({
  id,
  projectID,
  directory,
  title: id,
  cost: 0,
  tokens: 0,
  created: now - 60 * minute,
  idle: now - 5 * minute,
  outcome: 'succeeded',
  gone: false,
  ownState: 'finished',
  state: 'finished',
  running: false,
  activeAt: now - 5 * minute,
  waits: [],
  services: [],
  permissions: [],
  forms: [],
  links: { web: `/session/${id}`, terminal: `ocb://${id}`, command: `ocb ${id}` },
  pending: { permissions: 0, forms: 0 },
  children: [],
  ...fields
})

/** Working, last active a minute ago. */
export const working = (id: string, fields: Partial<VltraRow> = {}): VltraRow =>
  row(id, {
    idle: undefined,
    outcome: undefined,
    ownState: 'working',
    state: 'working',
    running: true,
    activityAt: now - minute,
    activeAt: now - minute,
    ...fields
  })

export const noCounts: VltraCounts = {
  blocked: 0,
  finished: 0,
  snoozed: 0,
  working: 0,
  stuck: 0,
  waiting: 0,
  subagents: 0,
  handled: 0
}

/** A snapshot of `rows`, all in one project and its main checkout. */
export const snapshotOf = (
  rows: ReadonlyArray<VltraRow>,
  connection: VltraConnection = connected
): VltraSnapshot => ({
  generatedAt: now,
  connection,
  counts: noCounts,
  projects: [
    {
      id: projectID,
      name: 'vltra',
      directory,
      worktrees: [{ directory, kind: 'root', rows }]
    }
  ],
  launches: []
})

/** A `vltra.changed` event. */
export const changeOf = (fields: Partial<VltraChange> = {}): VltraChange => ({
  initial: false,
  connection: connected,
  counts: noCounts,
  rows: [],
  removed: [],
  ...fields
})
