import { describe, expect, it } from 'vitest'
import {
  attribute,
  commandLabel,
  commandText,
  hostUsage,
  kindOf,
  leftoverAfter,
  mergeCommands,
  placeOf,
  scopeFolder,
  scopeLabel,
  sessionIn,
  sessionsById
} from '@/lib/data/vltra/host-usage'
import type { ScopeSample } from '@/lib/data/vltra/host-usage'
import { fromSnapshot } from '@/domain/VltraModel'
import type { OpenCodeSnapshot } from '@/domain/VltraModel'
import { buildRows } from '@/lib/data/vltra/snapshot'
import { baseTime, sessionRecord, webUrl } from '@/lib/data/vltra/testing/fixtures'
import type { HostCommand, RepoCheckout } from '@/domain/Vltra'
import { scopeReading } from '@/lib/services/host/testing/fake-host'
import { emptySnapshot } from '@/lib/services/opencode/testing/fake-opencode'

const gib = 2 ** 30

const minute = 60_000

const repos = '/home/me/dev/repos'

const app = '/user.slice/user-1000.slice/user@1000.service/app.slice'

const session = '/user.slice/user-1000.slice/user@1000.service/session.slice'

const dockerScope = (letter: string) => `/system.slice/docker-${letter.repeat(64)}.scope`

const oo = `${repos}/o-o`

const ooEffect = `${repos}/o-o-effect-ui-port`

const ooWidth = `${repos}/o-o-string-width-final`

const ooLost = `${repos}/o-o-fix-lost-send-ack`

const legendary = `${repos}/legendary-10x-feat-downstream-todos-decisions`

const checkouts: ReadonlyArray<RepoCheckout> = [
  {
    name: 'o-o',
    directory: oo,
    branch: 'main',
    worktrees: [
      { directory: ooEffect, branch: 'feat/effect-ui-port', owner: 'dotfiles' },
      { directory: ooWidth, branch: 'tooling/string-width-final', owner: 'dotfiles' },
      { directory: ooLost, branch: 'fix/lost-send-ack', owner: 'dotfiles' }
    ]
  },
  {
    name: 'legendary-10x',
    directory: `${repos}/legendary-10x`,
    worktrees: [{ directory: legendary, branch: 'feat/downstream-todos-decisions', owner: 'other' }]
  }
]

const now = baseTime + 10 * minute

// The Effect UI track: its root in its worktree, a working subagent in another worktree; the
// lost-send-ack session finished; an old session in legendary-10x, finished long ago.
const snapshot: OpenCodeSnapshot = {
  ...emptySnapshot,
  sessions: [
    sessionRecord('ses_effect', { directory: ooEffect, title: 'EFFECT UI: feat/effect-ui-port' }),
    sessionRecord('ses_width', {
      parentID: 'ses_effect',
      directory: ooWidth,
      title: 'String-width agent',
      created: baseTime + minute
    }),
    sessionRecord('ses_width_old', {
      parentID: 'ses_effect',
      directory: ooWidth,
      title: 'Earlier agent',
      idle: baseTime + 2 * minute,
      outcome: 'succeeded'
    }),
    sessionRecord('ses_lost', {
      directory: ooLost,
      title: 'Lost send ack',
      idle: baseTime + 3 * minute,
      outcome: 'succeeded'
    }),
    sessionRecord('ses_legendary', {
      directory: legendary,
      title: 'Todos',
      idle: baseTime + minute,
      outcome: 'succeeded'
    })
  ],
  running: ['ses_effect', 'ses_width'],
  projects: [{ id: 'prj_oo', name: 'o-o', directory: oo }]
}

const rows = buildRows(fromSnapshot(snapshot, now, new Map()), webUrl)

const scope = (path: string, fields: Partial<ScopeSample> = {}): ScopeSample => ({
  ...scopeReading(path),
  cores: 0,
  labels: {},
  ...fields
})

const pnpm = (...script: ReadonlyArray<string>) => ['node', '/usr/bin/pnpm', ...script]

it('keeps CI slot resources out of system services, including nested scopes', () => {
  const slots = [
    scope(`${app}/ci-slot@1.service`, { cores: 4, memory: gib }),
    scope(`${app}/ci-slot@2.service/docker.scope`, { cores: 2, swap: gib }),
    scope(`${app}/other.service`, { cores: 1 })
  ]

  const usage = hostUsage({
    sample: { at: now, cost: 1, cores: 7, scopes: slots },
    repos: [],
    rows: [],
    machine: { cores: 8, memory: 8 * gib }
  })

  expect(usage.kinds).toContainEqual({ kind: 'ci', cores: 6, memory: 2 * gib })
  expect(usage.services.others).toEqual({ count: 1, cores: 1, memory: 0 })
  expect(usage.groups).toEqual([])
})

describe('commands', () => {
  const text = (argv: ReadonlyArray<string>, names: ReadonlyArray<string> = []) =>
    commandText({ argv, names, path: `${app}/run-p1-i1.scope` })

  it("shows pnpm's script and arguments, without pnpm's flags, paths by their last part", () => {
    expect(text(pnpm('-s', 'models:check'))).toBe('pnpm models:check')
    expect(text(pnpm('--filter', 'web', 'test:e2e', '--grep', 'send'))).toBe(
      'pnpm test:e2e --grep send'
    )
    expect(
      text(pnpm('models:check', '--sync', '/repos/o-o/models/session-children.model.json'))
    ).toBe('pnpm models:check --sync …/session-children.model.json')
    expect(text(pnpm('exec', 'vitest', 'run'))).toBe('pnpm exec vitest run')
    expect(text(['/usr/local/bin/pnpm', 'dev'])).toBe('pnpm dev')
  })

  it('names other programs by their name and subcommand, Next by its server, Chrome as one', () => {
    expect(
      text(['/usr/bin/node', '/repos/x/node_modules/next/dist/bin/next'], ['next-server'])
    ).toBe('next-server')
    expect(text(['/repos/o-o/node_modules/.bin/workerd', 'serve', '--binary'])).toBe(
      'workerd serve'
    )
    expect(text(['/usr/bin/node', '/repos/x/scripts/build.js', '--prod'])).toBe('node build.js')
    expect(text(['/home/me/.cache/ms-playwright/chrome-headless-shell', '--headless'])).toBe(
      'chrome'
    )
    expect(text(['opencode', 'serve'])).toBe('opencode serve')
    expect(text([], ['everystate'])).toBe('everystate')
    expect(text([])).toBe('run-p1-i1.scope')
  })

  it('labels a command for the history by its script or program', () => {
    expect(commandLabel('pnpm models:check --sync …/x.json')).toBe('models:check')
    expect(commandLabel('pnpm exec vitest run')).toBe('vitest')
    expect(commandLabel('next-server')).toBe('next-server')
    expect(commandLabel('bash loop.sh')).toBe('loop.sh')
    expect(scopeLabel(scope(`${session}/opencode.service`, { role: 'opencode' }))).toBe('OpenCode')
  })
})

describe('kinds', () => {
  const kind = (argv: ReadonlyArray<string>, names: ReadonlyArray<string> = []) =>
    kindOf(scope(`${app}/run-p1-i1.scope`, { argv, names }))

  it('reads the kind from the command and its processes', () => {
    expect(kind(pnpm('models:check'))).toBe('model-check')
    expect(kind(pnpm('models:chart'))).toBe('model-check')
    expect(kind(['/opt/everystate/bin/everystate', 'check'])).toBe('model-check')
    expect(kind(pnpm('test:e2e'))).toBe('test')
    expect(kind(pnpm('test'))).toBe('test')
    expect(kind(pnpm('test:unit'), ['everystate', 'node'])).toBe('test')
    expect(kind(pnpm('exec', 'vitest'))).toBe('test')
    expect(kind(pnpm('exec', 'playwright', 'test'))).toBe('test')
    expect(kind(['/repos/o-o/node_modules/.bin/workerd', 'serve'])).toBe('test')
    expect(kind(pnpm('typecheck'))).toBe('build')
    expect(kind(pnpm('lint'))).toBe('build')
    expect(kind(pnpm('check:worker-size'))).toBe('build')
    expect(kind(pnpm('exec', 'oxfmt', 'playwright.config.ts'))).toBe('build')
    expect(kind(pnpm('verify'))).toBe('build')
    expect(kind(pnpm('build'))).toBe('build')
    expect(kind(pnpm('dev'))).toBe('dev-server')
    expect(
      kind(['/usr/bin/node', '/x/next/dist/server/lib/start-server.js'], ['next-server'])
    ).toBe('dev-server')
    expect(kind(pnpm('exec', 'vite'))).toBe('dev-server')
    expect(kind(pnpm('exec', 'wrangler', 'dev'))).toBe('dev-server')
    expect(kind(['/home/me/.agent-browser/chrome', '--headless'], ['chrome'])).toBe('browser')
    expect(kind(['postgres', '-c', 'fsync=off'], ['postgres'])).toBe('database')
    expect(kind(['sleep', '60'])).toBe('other')
  })

  it('takes services by their unit or role, whatever they run', () => {
    expect(kindOf(scope(`${session}/opencode.service`, { role: 'opencode' }))).toBe('service')
    expect(kindOf(scope(`${session}/caddy.service`, { argv: ['caddy', 'run'] }))).toBe('service')
    expect(
      kindOf(scope('/user.slice/user-1000.slice/session-2.scope', { argv: ['herdr', 'server'] }))
    ).toBe('service')
    expect(
      kindOf(scope('/system.slice/systemd-udevd.service/udev', { argv: ['systemd-udevd'] }))
    ).toBe('service')
    expect(kindOf(scope(`${app}/run-p1-i1.scope`, { argv: pnpm('dev') }))).toBe('dev-server')
    // Vltra started by hand: its run scope is still Vltra.
    expect(kindOf(scope(`${app}/run-p9-i9.scope`, { role: 'vltra', argv: pnpm('start') }))).toBe(
      'service'
    )
  })

  it('takes containers by their labels: test databases, e2e runtimes; else a service', () => {
    const postgres = { argv: ['postgres'], names: ['postgres'] }

    expect(
      kindOf(scope(dockerScope('a'), { ...postgres, labels: { 'o-o.test-pg': ooLost } }))
    ).toBe('database')
    // Docker unreachable: unlabelled, still a database by its processes.
    expect(kindOf(scope(dockerScope('a'), postgres))).toBe('database')
    expect(
      kindOf(
        scope(dockerScope('b'), { argv: ['sleep', 'infinity'], labels: { 'alchemy.runtime': 'x' } })
      )
    ).toBe('test')
    expect(kindOf(scope(dockerScope('c'), { argv: ['sleep', 'infinity'] }))).toBe('service')
  })
})

describe('places', () => {
  it('takes a hidden folder from a program run out of node_modules, a database from its label', () => {
    expect(
      scopeFolder(
        scope(`${app}/run-p1-i1.scope`, {
          argv: [`${ooLost}/node_modules/.pnpm/workerd/bin/workerd`, 'serve']
        })
      )
    ).toBe(ooLost)
    expect(scopeFolder(scope(dockerScope('a'), { labels: { 'yolk.test-pg': ooEffect } }))).toBe(
      ooEffect
    )
    expect(scopeFolder(scope(`${app}/run-p1-i1.scope`, { cwd: '/' }))).toBeUndefined()
    expect(scopeFolder(scope(`${app}/run-p1-i1.scope`, { cwd: '/proc/42/fdinfo' }))).toBeUndefined()
  })

  it('finds the innermost checkout, else keeps the folder', () => {
    expect(placeOf(checkouts, `${ooWidth}/packages/core`)).toEqual({
      repo: 'o-o',
      branch: 'tooling/string-width-final',
      directory: ooWidth,
      checkout: true
    })
    expect(placeOf(checkouts, '/tmp/sp3')).toEqual({
      repo: undefined,
      branch: undefined,
      directory: '/tmp/sp3',
      checkout: false
    })
  })

  it('picks the subagent at work there, and its root', () => {
    const found = sessionIn(rows, placeOf(checkouts, ooWidth), checkouts)

    expect(found?.session.id).toBe('ses_width')
    expect(found?.root.id).toBe('ses_effect')
    expect(found?.working).toBe(true)
  })

  it('takes the session that started it from its environment first', () => {
    const byId = sessionsById(rows)
    const elsewhere = placeOf(checkouts, '/tmp/sp3')

    expect(
      attribute({ scope: { session: 'ses_width' }, place: elsewhere, rows, repos: checkouts, byId })
    ).toMatchObject({ session: { id: 'ses_width' }, root: { id: 'ses_effect' }, working: true })
    // A finished session's command, its root at work: still at work.
    expect(
      attribute({
        scope: { session: 'ses_width_old' },
        place: elsewhere,
        rows,
        repos: checkouts,
        byId
      })?.working
    ).toBe(true)
    expect(
      attribute({ scope: { session: 'ses_lost' }, place: elsewhere, rows, repos: checkouts, byId })
    ).toMatchObject({ session: { id: 'ses_lost' }, working: false })
    // Unknown to Vltra: by its place.
    expect(
      attribute({
        scope: { session: 'ses_gone' },
        place: placeOf(checkouts, ooWidth),
        rows,
        repos: checkouts,
        byId
      })?.session.id
    ).toBe('ses_width')
  })

  it('takes the latest session there when none is at work', () => {
    const found = sessionIn(rows, placeOf(checkouts, ooLost), checkouts)

    expect(found?.session.id).toBe('ses_lost')
    expect(found?.working).toBe(false)
    expect(sessionIn(rows, placeOf(checkouts, '/tmp/sp3'), checkouts)).toBeUndefined()
  })
})

const sample = (scopes: ReadonlyArray<ScopeSample>) => ({ at: now, cores: 30, scopes, cost: 3 })

const machine = { cores: 32, memory: 62 * gib }

const usage = (scopes: ReadonlyArray<ScopeSample>) =>
  hostUsage({ sample: sample(scopes), repos: checkouts, rows, machine })

const hoursAgo = (hours: number) => now - hours * 3600_000

describe('who uses the host', () => {
  const check = scope(`${app}/run-p1-i1.scope`, {
    argv: pnpm('-s', 'models:check'),
    names: ['everystate', 'node'],
    cwd: ooWidth,
    cores: 21,
    memory: 5 * gib,
    swap: 1 * gib,
    pressure: { avg10: 10.2, avg60: 4, avg300: 0 },
    started: now - 12 * minute
  })

  const chart = scope(`${app}/run-p2-i2.scope`, {
    argv: pnpm('models:chart'),
    cwd: ooLost,
    cores: 1,
    memory: 0.7 * gib,
    started: now - minute
  })

  const devServer = scope(`${app}/run-p3-i3.scope`, {
    argv: ['/usr/bin/node', `${legendary}/node_modules/next/dist/bin/next`],
    names: ['next-server'],
    cwd: legendary,
    memory: 0.5 * gib,
    started: hoursAgo(6)
  })

  const services = [
    scope(`${session}/opencode.service`, { role: 'opencode', cores: 0.8, memory: 1.9 * gib }),
    scope(`${session}/vltra.service`, { role: 'vltra', cores: 0.2, memory: 1.1 * gib }),
    scope(`${session}/caddy.service`, { argv: ['caddy'], memory: 0.1 * gib }),
    scope(dockerScope('a'), {
      argv: ['postgres'],
      names: ['postgres'],
      labels: { 'o-o.test-pg': ooLost },
      memory: 0.2 * gib,
      swap: 0.8 * gib,
      started: hoursAgo(30)
    })
  ]

  it("files a subagent's command under its root session, named by the subagent", () => {
    const [group] = usage([check, chart]).groups

    expect(group).toMatchObject({
      session: { id: 'ses_effect', title: 'EFFECT UI: feat/effect-ui-port' },
      repo: 'o-o',
      branch: 'feat/effect-ui-port',
      working: 2,
      cores: 21,
      memory: 6 * gib
    })
    expect(group?.commands).toEqual([
      {
        kind: 'model-check',
        command: 'pnpm models:check',
        instances: 1,
        browsers: 0,
        agent: 'String-width agent',
        cores: 21,
        memory: 6 * gib,
        age: 12 * 60,
        memoryWait: 10.2,
        repo: 'o-o',
        branch: 'tooling/string-width-final',
        directory: ooWidth
      }
    ])
  })

  it('files a short command under the latest session there, though it finished', () => {
    const groups = usage([check, chart]).groups

    expect(groups.map(group => group.session?.id)).toEqual(['ses_effect', 'ses_lost'])
    expect(groups[1]?.working).toBe(0)
    expect(groups[1]?.commands[0]?.agent).toBeUndefined()
  })

  it('calls a command over an hour old with no session at work there a leftover', () => {
    const stale = { ...chart, started: now - leftoverAfter * 1000 - minute }
    const result = usage([check, stale, devServer])

    expect(result.groups.map(group => group.session?.id)).toEqual(['ses_effect'])
    expect(result.leftovers.map(item => [item.command, item.repo, item.branch])).toEqual([
      ['pnpm models:chart', 'o-o', 'fix/lost-send-ack'],
      ['next-server', 'legendary-10x', 'feat/downstream-todos-decisions']
    ])
    // At work there, an old command is the session's.
    expect(usage([{ ...check, started: hoursAgo(3) }]).leftovers).toEqual([])
  })

  it('keeps commands with no session as their place', () => {
    const [group] = usage([
      scope(`${app}/run-p5-i5.scope`, { argv: ['chrome'], names: ['chrome'], cwd: '/tmp/sp3' }),
      scope(`${app}/run-p6-i6.scope`, { argv: ['chrome'], names: ['chrome'], cwd: '/tmp/sp3' })
    ]).groups

    expect(group?.session).toBeUndefined()
    expect(group).toMatchObject({ directory: '/tmp/sp3', working: 0 })
    expect(group?.commands.map(item => [item.command, item.instances])).toEqual([['chrome', 2]])
  })

  it("files commands split out of OpenCode's cgroup by their session, else as OpenCode's shell", () => {
    const shell = (root: number, fields: Partial<ScopeSample>) =>
      scope(`${session}/opencode.service#${root}`, {
        within: 'opencode',
        argv: ['/bin/bash', '/tmp/loop.sh'],
        names: ['MainThread', 'loop.sh'],
        cwd: '/tmp',
        cores: 16,
        memory: 2 * gib,
        started: now - 5 * minute,
        ...fields
      })

    const result = usage([
      services[0] ?? check,
      shell(210, { session: 'ses_width' }),
      shell(220, {}),
      shell(230, { argv: ['node', '/tmp/burn.js'], cwd: undefined })
    ])

    expect(result.services.opencode).toEqual({ count: 1, cores: 0.8, memory: 1.9 * gib })
    expect(result.groups.map(group => [group.session?.id, group.label, group.directory])).toEqual([
      ['ses_effect', undefined, ooEffect],
      [undefined, 'OpenCode shell', '/tmp'],
      [undefined, 'OpenCode shell', undefined]
    ])
    expect(result.groups[0]?.commands[0]).toMatchObject({
      kind: 'other',
      command: 'bash loop.sh',
      agent: 'String-width agent',
      cores: 16
    })
  })

  it('counts OpenCode, Vltra, idle test databases and other services apart', () => {
    const result = usage([...services, check])

    expect(result.services).toEqual({
      opencode: { count: 1, cores: 0.8, memory: 1.9 * gib },
      vltra: { count: 1, cores: 0.2, memory: 1.1 * gib },
      databases: { count: 1, cores: 0, memory: 1 * gib },
      others: { count: 1, cores: 0, memory: 0.1 * gib }
    })
    expect(result.leftovers).toEqual([])
  })

  it("puts a test database to work in its checkout's working session", () => {
    const busyDatabase = scope(dockerScope('b'), {
      argv: ['postgres'],
      labels: { 'o-o.test-pg': ooWidth },
      cores: 0.5,
      memory: 0.3 * gib
    })

    const [group] = usage([check, busyDatabase]).groups

    expect(group?.commands.map(item => [item.kind, item.command])).toEqual([
      ['model-check', 'pnpm models:check'],
      ['database', 'test:pg']
    ])
    expect(usage([check, busyDatabase]).services.databases.count).toBe(0)
  })

  it('adds up each kind and orders groups by their share of cores and memory', () => {
    const hungry = scope(`${app}/run-p7-i7.scope`, {
      argv: ['node', 'x.js'],
      cwd: '/tmp/hungry',
      memory: 40 * gib
    })

    const result = usage([...services, check, chart, hungry])

    expect(result.groups.map(group => group.session?.id ?? group.directory)).toEqual([
      'ses_effect',
      '/tmp/hungry',
      'ses_lost'
    ])
    expect(result.kinds.map(share => share.kind)).toEqual([
      'model-check',
      'service',
      'other',
      'database'
    ])
    expect(result.kinds[0]).toEqual({ kind: 'model-check', cores: 22, memory: 6.7 * gib })
    expect(result).toMatchObject({ at: now, cores: 30, cost: 3 })
  })
})

describe('merging commands', () => {
  const command = (overrides: Partial<HostCommand>): HostCommand => ({
    kind: 'browser',
    command: 'chrome',
    instances: 1,
    browsers: 0,
    cores: 1,
    memory: gib,
    memoryWait: 0,
    directory: '/tmp/a',
    ...overrides
  })

  it('sums alike commands in one place, the longest age and the largest wait', () => {
    expect(
      mergeCommands([
        command({ age: 60, memoryWait: 2 }),
        command({ age: 600, memoryWait: 7 }),
        command({ directory: '/tmp/b' })
      ])
    ).toEqual([
      command({ instances: 2, cores: 2, memory: 2 * gib, age: 600, memoryWait: 7 }),
      command({ directory: '/tmp/b' })
    ])
  })
})
