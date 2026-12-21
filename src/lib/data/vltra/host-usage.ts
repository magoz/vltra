import { isWithin } from '@/domain/Checkouts'
import { testDatabaseLabels } from '@/lib/data/vltra/test-databases'
import type {
  CiStatus,
  HostCommand,
  HostGroup,
  HostKind,
  HostServices,
  HostShare,
  HostTally,
  HostUsage,
  RepoCheckout,
  VltraChildRow,
  VltraRow
} from '@/domain/Vltra'
import { isBrowser } from '@/lib/services/host/proc'
import type { ScopeReading, ScopeRole } from '@/lib/services/host/service'

// Who uses the host, from the sampler's latest sample (DESIGN.md "Host"): each leaf cgroup is one
// command (the dotfiles pnpm shim gives every agent's pnpm command a `run-*.scope` of its own), a
// browser, a container or a service. Pure: classification by command line, then attribution by
// folder → checkout (the launcher's list) → the session working there → its root session.

/** One leaf cgroup in a sample: its reading, the cores it used since the last, its labels. */
export type ScopeSample = ScopeReading & {
  /** CPU over the last interval: CPU seconds per second. */
  readonly cores: number
  /** Its Docker container's labels (`docker-<id>.scope`), when Docker answered. */
  readonly labels: Readonly<Record<string, string>>
}

/** The label alchemy puts on its e2e runtime containers. */
export const alchemyLabel = 'alchemy.runtime'

/** Every label the sampler asks Docker for. */
export const sampledLabels: ReadonlyArray<string> = [...testDatabaseLabels, alchemyLabel]

/** A Docker container's cgroup: `docker-<64 hex>.scope`; its id. */
export const dockerId = (path: string): string | undefined =>
  /\/docker-([0-9a-f]{64})\.scope$/.exec(path)?.[1]

const unitName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

const isCiSlot = (path: string) => /\/ci-slot@\d+\.service(?:\/|$)/.test(path)

const baseName = (file: string) => file.slice(file.lastIndexOf('/') + 1)

/**
 * A long-lived unit rather than a command: in a systemd service (OpenCode, Vltra, Caddy, the
 * system's; the user manager `user@1000.service` holds everything of the user's, so not that), a
 * login session's scope (Herdr) or the user manager's own.
 */
const isServiceUnit = (path: string) =>
  /\/session-[^/]+\.scope$|\/init\.scope$/.test(path) ||
  path.split('/').some(part => part.endsWith('.service') && !/^user@\d+\.service$/.test(part))

const isPnpm = (arg: string) => /(^|\/)pnpm(\.c?js)?$/.test(arg)

/** pnpm's own flags that take a value (`--filter app`), skipped with it. */
const pnpmValueFlags = new Set(['--filter', '-F', '-C', '--dir', '--workspace-root'])

/** An argument as shown: a path by its last part (`…/session-children.model.json`). */
const shownArgument = (arg: string) => (arg.includes('/') ? `…/${baseName(arg)}` : arg)

/** At most this many arguments after the script or program. */
const shownArguments = 3

/** `pnpm -s models:check --sync x` → `models:check --sync x`; undefined when not pnpm. */
const pnpmScript = (argv: ReadonlyArray<string>): ReadonlyArray<string> | undefined => {
  const at = argv.slice(0, 2).findIndex(isPnpm)

  if (at < 0) return undefined

  const rest = argv.slice(at + 1)
  const words: Array<string> = []

  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index] ?? ''

    if (words.length === 0 && arg.startsWith('-')) {
      if (pnpmValueFlags.has(arg)) index += 1

      continue
    }

    words.push(arg)
  }

  // `pnpm exec vitest`, `pnpm run build`: the program or script is the next word.
  const lead = ['exec', 'run', 'dlx'].includes(words[0] ?? '') ? 2 : 1

  return [...words.slice(0, lead), ...words.slice(lead, lead + shownArguments).map(shownArgument)]
}

const interpreters = new Set(['node', 'bun', 'deno', 'python', 'python3', 'sh', 'bash', 'zsh'])

/**
 * The command as the panel shows it: `pnpm models:check …`, `next-server`, `workerd serve`,
 * `node build.js`; from the processes' names without a command line; else the unit's name.
 */
export const commandText = (scope: Pick<ScopeReading, 'argv' | 'names' | 'path'>): string => {
  const script = pnpmScript(scope.argv)

  if (script !== undefined) return ['pnpm', ...script].join(' ')

  if (scope.names.includes('next-server')) return 'next-server'

  const [program = '', next = ''] = scope.argv
  const name = baseName(program)

  // Chrome, Chromium, the headless shell: one name, so a run's browsers count as one row.
  if (isBrowser(name.slice(0, 15)) || isBrowser(scope.names[0] ?? '')) return 'chrome'

  if (name === '') return scope.names[0] ?? unitName(scope.path)

  if (interpreters.has(name) && next !== '' && !next.startsWith('-')) {
    return `${name} ${baseName(next)}`
  }

  return /^[a-z][\w:-]*$/.test(next) ? `${name} ${next}` : name
}

/** A command's short name for the history's labels: `models:check`, `vitest`, `loop.sh`. */
export const commandLabel = (command: string): string => {
  const words = command.split(' ')

  // `bash loop.sh`, `node burn.js`: the script.
  if (interpreters.has(words[0] ?? '') && words[1] !== undefined) return words[1]

  if (words[0] !== 'pnpm') return words[0] ?? command

  return ['exec', 'run', 'dlx'].includes(words[1] ?? '')
    ? (words[2] ?? command)
    : (words[1] ?? command)
}

/** Rules over the command and its processes' names, the first match wins. */
const kindRules: ReadonlyArray<readonly [HostKind, RegExp]> = [
  ['model-check', /\bmodels:(check|chart)\b|\beverystate\b|\btlc\b/],
  ['test', /\btest(:[\w:-]+)?\b|\bvitest\b|\bplaywright\b|\bworkerd\b/],
  ['build', /\b(build|check|tsc|typecheck|lint|verify|oxlint|eslint|oxfmt|prettier|format)\b/],
  [
    'dev-server',
    /\bnext dev\b|\bnext-server\b|\bvite\b|\bwrangler dev\b|\balchemy dev\b|^pnpm dev(:\S+)?\b/
  ],
  ['browser', /\b(chrome|chromium|chromium-browse|headless_shell)\b/],
  ['database', /\b(postgres|mysqld|redis-server)\b/]
]

/** A command without its arguments: `pnpm models:check`, `pnpm exec oxfmt`, `workerd serve`. */
const commandHead = (command: string): string => {
  const words = command.split(' ')
  const lead = words[0] === 'pnpm' && ['exec', 'run', 'dlx'].includes(words[1] ?? '') ? 3 : 2

  return words.slice(0, lead).join(' ')
}

const isTestDatabase = (labels: Readonly<Record<string, string>>) =>
  testDatabaseLabels.some(label => labels[label] !== undefined)

/**
 * What a cgroup is: OpenCode's and Vltra's own and every service unit are services; a container is
 * a test database by its `test:pg` label (or a database by its processes), an e2e runtime by
 * alchemy's label, else a service; the rest by its command without arguments, with them, else its
 * processes' names (`kindRules`).
 */
export const kindOf = (scope: Omit<ScopeSample, 'cores'>): HostKind => {
  if (isCiSlot(scope.path)) return 'ci'

  if (scope.role !== undefined || isServiceUnit(scope.path)) return 'service'

  // The command first (`pnpm test:unit` running model checkers is a test), then its processes.
  const kind =
    [commandHead(commandText(scope)), commandText(scope), scope.names.join(' ')]
      .map(text => kindRules.find(([, rule]) => rule.test(text))?.[0])
      .find(found => found !== undefined) ?? 'other'

  if (dockerId(scope.path) === undefined) return kind

  if (isTestDatabase(scope.labels) || kind === 'database') return 'database'

  return scope.labels[alchemyLabel] === undefined ? 'service' : 'test'
}

/** What the panel calls a cgroup: `OpenCode`, `Vltra`, `test:pg`, else its command (`commandText`). */
export const scopeCommand = (scope: Omit<ScopeSample, 'cores'>): string => {
  if (isCiSlot(scope.path)) return 'CI'

  if (scope.role === 'opencode') return 'OpenCode'

  if (scope.role === 'vltra') return 'Vltra'

  if (dockerId(scope.path) !== undefined && isTestDatabase(scope.labels)) return 'test:pg'

  if (dockerId(scope.path) !== undefined && scope.labels[alchemyLabel] !== undefined) {
    return 'alchemy runtime'
  }

  return commandText(scope)
}

/** A cgroup's short name in the history: `models:check`, `OpenCode`, `test:pg`. */
export const scopeLabel = (scope: Omit<ScopeSample, 'cores'>): string =>
  scope.role === undefined ? commandLabel(scopeCommand(scope)) : scopeCommand(scope)

/**
 * Where a cgroup works: its folder; a hidden one from a program run out of a checkout's
 * `node_modules` (an orphaned `workerd`); a test database's from its label.
 */
export const scopeFolder = (scope: Omit<ScopeSample, 'cores'>): string | undefined => {
  // `/` and `/proc/…` (a Chrome renderer's sandbox) say nothing of where it works.
  if (scope.cwd !== undefined && scope.cwd !== '/' && !scope.cwd.startsWith('/proc/')) {
    return scope.cwd
  }

  const labelled = testDatabaseLabels.map(label => scope.labels[label]).find(Boolean)

  if (labelled !== undefined && labelled.startsWith('/')) return labelled

  const installed = scope.argv
    .slice(0, 2)
    .map(arg => /^(\/.+?)\/node_modules\//.exec(arg)?.[1])
    .find(Boolean)

  return installed
}

type Place = {
  readonly repo: string | undefined
  readonly branch: string | undefined
  /** The checkout's folder, else the command's own. */
  readonly directory: string
  readonly checkout: boolean
}

/** The innermost checkout (a primary or a linked worktree) holding `directory`; else the folder. */
export const placeOf = (repos: ReadonlyArray<RepoCheckout>, directory: string): Place =>
  repos
    .flatMap(repo => [
      { repo: repo.name, directory: repo.directory, branch: repo.branch, checkout: true },
      ...repo.worktrees.map(worktree => ({
        repo: repo.name,
        directory: worktree.directory,
        branch: worktree.branch,
        checkout: true
      }))
    ])
    .filter(place => isWithin(directory, place.directory))
    .reduce<Place>(
      (best, place) =>
        !best.checkout || place.directory.length > best.directory.length ? place : best,
      { repo: undefined, branch: undefined, directory, checkout: false }
    )

type Session = VltraRow | VltraChildRow

/** Whether a session (alone, not its subagents) is at work: running, or working or blocked. */
const atWork = (row: Session) =>
  row.running || row.ownState === 'working' || row.ownState === 'blocked'

const depthOf = (row: Session) => ('depth' in row ? row.depth : 0)

/** A session in a place and the root session whose track it belongs to. */
export type Attribution = { readonly session: Session; readonly root: VltraRow }

/**
 * The sessions of a place: in its checkout (and not in a checkout inside it), or, for a plain
 * folder, sessions whose folder holds it and holds no checkout (so a session in `~` claims nothing).
 */
const sessionsAt = (
  rows: ReadonlyArray<VltraRow>,
  place: Place,
  repos: ReadonlyArray<RepoCheckout>
): ReadonlyArray<Attribution> =>
  rows.flatMap(root =>
    [root, ...root.children].flatMap(session => {
      if (session.gone) return []

      const here = place.checkout
        ? isWithin(session.directory, place.directory) &&
          placeOf(repos, session.directory).directory === place.directory
        : isWithin(place.directory, session.directory) &&
          !repos.some(
            repo =>
              isWithin(repo.directory, session.directory) ||
              repo.worktrees.some(worktree => isWithin(worktree.directory, session.directory))
          )

      return here ? [{ session, root }] : []
    })
  )

/**
 * The session a command in `place` belongs to: among those at work there, a subagent before its
 * parent (it ran the command more likely), then the latest; with none at work, the latest there.
 * `working` tells which.
 */
export const sessionIn = (
  rows: ReadonlyArray<VltraRow>,
  place: Place,
  repos: ReadonlyArray<RepoCheckout>
): (Attribution & { readonly working: boolean }) | undefined => {
  const here = sessionsAt(rows, place, repos)
  const busy = here.filter(item => atWork(item.session))
  const pool = busy.length > 0 ? busy : here

  const best = pool.reduce<Attribution | undefined>((current, item) => {
    if (current === undefined) return item

    const deeper = depthOf(item.session) - depthOf(current.session)

    if (busy.length > 0 && deeper !== 0) return deeper > 0 ? item : current

    return item.session.activeAt > current.session.activeAt ? item : current
  }, undefined)

  return best === undefined ? undefined : { ...best, working: busy.length > 0 }
}

/** Every session by id, with the root session whose track it belongs to. */
export const sessionsById = (rows: ReadonlyArray<VltraRow>): ReadonlyMap<string, Attribution> =>
  new Map(
    rows.flatMap(root =>
      [root, ...root.children].map(session => [session.id, { session, root }] as const)
    )
  )

/**
 * Who a cgroup belongs to: the session that started it (`OPENCODE_SESSION_ID` in its environment),
 * at work when it or its root is, or another session is where it runs; without one (a container, a
 * session Vltra does not list), the session of its place (`sessionIn`).
 */
export const attribute = (input: {
  readonly scope: Pick<ScopeReading, 'session'>
  readonly place: Place | undefined
  readonly rows: ReadonlyArray<VltraRow>
  readonly repos: ReadonlyArray<RepoCheckout>
  readonly byId: ReadonlyMap<string, Attribution>
}): (Attribution & { readonly working: boolean }) | undefined => {
  const { scope, place, rows, repos, byId } = input
  const local = place === undefined ? undefined : sessionIn(rows, place, repos)
  const exact = scope.session === undefined ? undefined : byId.get(scope.session)

  if (exact === undefined) return local

  return {
    ...exact,
    working: atWork(exact.session) || atWork(exact.root) || local?.working === true
  }
}

/** A command running this long with no session at work where it runs is a leftover. */
export const leftoverAfter = 3600

/** A test database using this many cores is in use: it joins its session's track. */
const activeDatabase = 0.1

/** The machine a group's weight is measured against. */
export type Machine = { readonly cores: number; readonly memory: number }

/** A group's or command's share of the machine: of the cores plus of the memory. */
export const weight = (item: Pick<HostCommand, 'cores' | 'memory'>, machine: Machine): number =>
  (machine.cores > 0 ? item.cores / machine.cores : 0) +
  (machine.memory > 0 ? item.memory / machine.memory : 0)

const heaviestFirst = <Item extends Pick<HostCommand, 'cores' | 'memory'>>(
  items: ReadonlyArray<Item>,
  machine: Machine
): ReadonlyArray<Item> =>
  items.toSorted((left, right) => weight(right, machine) - weight(left, machine))

/** Rows alike in one place (`chrome` ×4) as one, `instances` counting them. */
export const mergeCommands = (commands: ReadonlyArray<HostCommand>): ReadonlyArray<HostCommand> =>
  Array.from(
    Map.groupBy(commands, item =>
      JSON.stringify([item.kind, item.command, item.directory ?? null, item.agent ?? null])
    ).values(),
    (alike): HostCommand =>
      alike.reduce((sum, item) => ({
        ...sum,
        instances: sum.instances + item.instances,
        browsers: sum.browsers + item.browsers,
        cores: sum.cores + item.cores,
        memory: sum.memory + item.memory,
        age:
          sum.age === undefined || item.age === undefined
            ? (sum.age ?? item.age)
            : Math.max(sum.age, item.age),
        memoryWait: Math.max(sum.memoryWait, item.memoryWait)
      }))
  )

const emptyTally: HostTally = { count: 0, cores: 0, memory: 0 }

const addTo = (tally: HostTally | undefined, item: Pick<HostCommand, 'cores' | 'memory'>) => ({
  count: (tally?.count ?? 0) + 1,
  cores: (tally?.cores ?? 0) + item.cores,
  memory: (tally?.memory ?? 0) + item.memory
})

/** What commands split out of a service's cgroup with no session known are. */
const shellLabels: Readonly<Record<ScopeRole, string>> = {
  opencode: 'OpenCode shell',
  vltra: 'Vltra shell'
}

/** The sampler's latest sample, as `host-sampler.ts` keeps it. */
export type HostSampleInput = {
  readonly ci?: CiStatus | undefined
  readonly at: number
  /** Cores in use, the whole machine. */
  readonly cores: number
  readonly scopes: ReadonlyArray<ScopeSample>
  /** How long reading the cgroups took, ms. */
  readonly cost: number
}

/** Commands with no session in one place (split out of OpenCode's cgroup or not). */
type Spot = {
  readonly within: ScopeRole | undefined
  readonly directory: string | undefined
  readonly commands: Array<HostCommand>
}

type Track = {
  readonly root: VltraRow
  readonly commands: Array<HostCommand>
}

/**
 * The sample by who (`GET /api/vltra/host/usage`): each kind's share; the root sessions' tracks
 * (their subagents' commands in them, with the subagent's title), places without a session, both
 * heaviest first; the services (OpenCode, Vltra, idle test databases, the rest); and the
 * leftovers: commands over an hour old with no session at work where they run.
 */
export const hostUsage = (input: {
  readonly sample: HostSampleInput
  readonly repos: ReadonlyArray<RepoCheckout>
  readonly rows: ReadonlyArray<VltraRow>
  readonly machine: Machine
}): HostUsage => {
  const { sample, repos, rows, machine } = input
  const kinds = new Map<HostKind, HostShare>()
  const tracks = new Map<string, Track>()
  // Commands with no session, by where they run and whether in OpenCode's shell.
  const places = new Map<string, Spot>()
  const leftovers: Array<HostCommand> = []
  const byId = sessionsById(rows)

  let services: HostServices = { databases: emptyTally, others: emptyTally }

  for (const scope of sample.scopes) {
    const kind = kindOf(scope)
    const memory = scope.memory + scope.swap
    const share = kinds.get(kind)

    kinds.set(kind, {
      kind,
      cores: (share?.cores ?? 0) + scope.cores,
      memory: (share?.memory ?? 0) + memory
    })

    if (kind === 'ci') continue

    const folder = scopeFolder(scope)
    const place = folder === undefined ? undefined : placeOf(repos, folder)

    const age =
      scope.started === undefined ? undefined : Math.max(0, (sample.at - scope.started) / 1000)

    const command: HostCommand = {
      kind,
      command: scopeCommand(scope),
      instances: 1,
      browsers: kind === 'browser' ? 0 : scope.browsers,
      cores: scope.cores,
      memory,
      age,
      memoryWait: scope.pressure?.avg10 ?? 0,
      repo: place?.repo,
      branch: place?.branch,
      directory: place?.directory
    }

    if (scope.role === 'opencode') {
      services = { ...services, opencode: addTo(services.opencode, command) }

      continue
    }

    if (scope.role === 'vltra') {
      services = { ...services, vltra: addTo(services.vltra, command) }

      continue
    }

    const found = attribute({ scope, place, rows, repos, byId })

    if (kind === 'service') {
      services = { ...services, others: addTo(services.others, command) }

      continue
    }

    // A test database waits warm between runs: the session's only while it serves one.
    if (kind === 'database' && !(found?.working === true && scope.cores >= activeDatabase)) {
      services = { ...services, databases: addTo(services.databases, command) }

      continue
    }

    if (found?.working !== true && (age ?? 0) > leftoverAfter) {
      leftovers.push(command)

      continue
    }

    if (found === undefined) {
      // OpenCode's own shell with no session known stays apart from other commands there.
      const key = `${scope.within ?? ''}:${place?.directory ?? ''}`

      const spot = places.get(key) ?? {
        within: scope.within,
        directory: place?.directory,
        commands: []
      }

      spot.commands.push(command)
      places.set(key, spot)

      continue
    }

    const track = tracks.get(found.root.id) ?? { root: found.root, commands: [] }

    track.commands.push(
      found.session.id === found.root.id
        ? command
        : { ...command, agent: found.session.title ?? found.session.id }
    )
    tracks.set(found.root.id, track)
  }

  const totals = (commands: ReadonlyArray<HostCommand>) => ({
    cores: commands.reduce((sum, item) => sum + item.cores, 0),
    memory: commands.reduce((sum, item) => sum + item.memory, 0)
  })

  const sessionGroups = Array.from(tracks.values(), ({ root, commands }): HostGroup => {
    const where = placeOf(repos, root.directory)

    return {
      session: { id: root.id, title: root.title },
      repo: where.repo ?? commands[0]?.repo,
      branch: where.branch,
      directory: where.directory,
      working: [root, ...root.children].filter(atWork).length,
      ...totals(commands),
      commands: heaviestFirst(mergeCommands(commands), machine)
    }
  })

  const placeGroups = Array.from(places.values(), ({ within, directory, commands }): HostGroup => {
    const where = directory === undefined ? undefined : placeOf(repos, directory)

    return {
      label: within === undefined ? undefined : shellLabels[within],
      repo: where?.repo,
      branch: where?.branch,
      directory: where?.directory,
      working: 0,
      ...totals(commands),
      commands: heaviestFirst(mergeCommands(commands), machine)
    }
  })

  return {
    at: sample.at,
    ci: sample.ci,
    cores: sample.cores,
    kinds: Array.from(kinds.values()).toSorted(
      (left, right) => right.cores - left.cores || right.memory - left.memory
    ),
    groups: heaviestFirst([...sessionGroups, ...placeGroups], machine),
    services,
    leftovers: heaviestFirst(mergeCommands(leftovers), machine),
    cost: sample.cost
  }
}
