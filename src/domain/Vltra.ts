import { Schema } from 'effect'

// Wire and domain schemas for Vltra. These are the shapes served by `GET /api/vltra` and the
// `vltra.changed` SSE event, so non-browser clients (the ocb plugin) can decode them too.

/**
 * Row state, in priority order: the first applicable state wins (DESIGN.md "Session state").
 *
 * - blocked: a permission or form is pending (needs me).
 * - working: a run is active.
 * - finished: the latest run ended and I have not handled it (needs me).
 * - handled: I handled the latest run, the session never ran, or its folder is gone.
 */
export const VltraState = Schema.Literals(['blocked', 'working', 'finished', 'handled'])

export type VltraState = typeof VltraState.Type

export const vltraStatePriority: ReadonlyArray<VltraState> = [
  'blocked',
  'working',
  'finished',
  'handled'
]

/** Outcome of the last completed execution, as recorded by OpenCode at `time.idle`. */
export const Outcome = Schema.Literals(['succeeded', 'failed', 'interrupted'])

export type Outcome = typeof Outcome.Type

/**
 * Why a run was interrupted (OpenCode puts it on the event only): `user` is any client's Stop,
 * `inactivity` is OpenCode stopping an evicted location's runs, `shutdown` is a server restart
 * (the run resumes), `superseded` is declared but unused in 2.0.20.
 */
export const InterruptReason = Schema.Literals(['user', 'inactivity', 'shutdown', 'superseded'])

export type InterruptReason = typeof InterruptReason.Type

/**
 * A snooze: the run ending at `idle` stays out of the needs-me list until `until` (epoch ms). A
 * new run (another `idle`) ends it, like a new run ends `handled`.
 */
export const Snooze = Schema.Struct({ idle: Schema.Number, until: Schema.Number })

export type Snooze = typeof Snooze.Type

/** The OpenCode session fields Vltra reads. Times are epoch milliseconds. */
export const SessionRecord = Schema.Struct({
  id: Schema.String,
  parentID: Schema.optional(Schema.String),
  projectID: Schema.String,
  directory: Schema.String,
  title: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  cost: Schema.Number,
  /** Tokens its steps read or wrote anew (cache reads left out), subagents not included. */
  tokens: Schema.Number,
  created: Schema.Number,
  /** End of the latest run; identifies the run. */
  idle: Schema.optional(Schema.Number),
  /** OpenCode's own read marker (`viewed < idle` = unread in OpenCode UIs). */
  viewed: Schema.optional(Schema.Number),
  archived: Schema.optional(Schema.Number),
  outcome: Schema.optional(Outcome),
  /** Vltra's marker (`metadata.vltra.handled`): the `idle` of the last run I handled. */
  handled: Schema.optional(Schema.Number),
  /** Vltra's marker (`metadata.vltra.reopened`): the `idle` of a gone-folder run I reopened. */
  reopened: Schema.optional(Schema.Number),
  /** Vltra's marker (`metadata.vltra.snoozed`): see `Snooze`. */
  snoozed: Schema.optional(Snooze)
})

export type SessionRecord = typeof SessionRecord.Type

export const PendingPermission = Schema.Struct({
  id: Schema.String,
  sessionID: Schema.String,
  action: Schema.String,
  resources: Schema.Array(Schema.String),
  message: Schema.optional(Schema.String)
})

export type PendingPermission = typeof PendingPermission.Type

export const FormOption = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  description: Schema.optional(Schema.String)
})

export type FormOption = typeof FormOption.Type

/** One visibility condition: the field is active only while every condition holds. */
export const FormCondition = Schema.Struct({
  key: Schema.String,
  op: Schema.Literals(['eq', 'neq']),
  value: Schema.Union([Schema.String, Schema.Number, Schema.Boolean])
})

export type FormCondition = typeof FormCondition.Type

const formFieldBase = {
  key: Schema.String,
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  required: Schema.optional(Schema.Boolean),
  when: Schema.optional(Schema.Array(FormCondition))
}

/**
 * A form (agent question) field, as OpenCode's `Form.Field` minus validation details Vltra does not
 * enforce (OpenCode validates the answer). `external` fields link out and take no answer.
 */
export const FormField = Schema.Union([
  Schema.Struct({
    ...formFieldBase,
    type: Schema.Literal('string'),
    placeholder: Schema.optional(Schema.String),
    default: Schema.optional(Schema.String),
    options: Schema.optional(Schema.Array(FormOption)),
    /** With options: a free-text answer is allowed too. */
    custom: Schema.optional(Schema.Boolean)
  }),
  Schema.Struct({
    ...formFieldBase,
    type: Schema.Literals(['number', 'integer']),
    minimum: Schema.optional(Schema.Number),
    maximum: Schema.optional(Schema.Number),
    default: Schema.optional(Schema.Number)
  }),
  Schema.Struct({
    ...formFieldBase,
    type: Schema.Literal('boolean'),
    default: Schema.optional(Schema.Boolean)
  }),
  Schema.Struct({
    ...formFieldBase,
    type: Schema.Literal('multiselect'),
    options: Schema.Array(FormOption),
    default: Schema.optional(Schema.Array(Schema.String))
  }),
  Schema.Struct({
    key: Schema.String,
    type: Schema.Literal('external'),
    url: Schema.String,
    title: Schema.optional(Schema.String),
    description: Schema.optional(Schema.String)
  })
])

export type FormField = typeof FormField.Type

export const PendingForm = Schema.Struct({
  id: Schema.String,
  sessionID: Schema.String,
  title: Schema.String,
  fields: Schema.Array(FormField)
})

export type PendingForm = typeof PendingForm.Type

export const ProjectRecord = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  directory: Schema.String
})

export type ProjectRecord = typeof ProjectRecord.Type

export const RetryInfo = Schema.Struct({
  attempt: Schema.Number,
  at: Schema.Number,
  message: Schema.String
})

export type RetryInfo = typeof RetryInfo.Type

/**
 * What a running session is doing right now, from the live event stream only (a resync forgets
 * it until the next step): waiting on the model, writing its answer, or calling a tool.
 */
export const SessionActivity = Schema.Struct({
  kind: Schema.Literals(['thinking', 'writing', 'tool']),
  /** Tool name, for `tool`. */
  tool: Schema.optional(Schema.String),
  /** Short human-readable tool input (command, path, pattern, ...), for `tool`. */
  detail: Schema.optional(Schema.String)
})

export type SessionActivity = typeof SessionActivity.Type

/**
 * Something that will wake the session's agent, which waits on it once its run has ended:
 * - `script`: a shell command OpenCode runs for the session (`/api/shell`, `metadata.sessionID`)
 *   that listens on no port; OpenCode wakes the agent when it exits.
 * - `watch`: an `until` watch (the dotfiles plugin's `waits`): woken when its condition holds or
 *   at its deadline, or on every tick when `recurring`.
 */
export const SessionWait = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('script'),
    id: Schema.String,
    /** The command's first line, clipped. */
    command: Schema.String,
    started: Schema.Number
  }),
  Schema.Struct({
    kind: Schema.Literal('watch'),
    id: Schema.String,
    label: Schema.String,
    recurring: Schema.Boolean,
    started: Schema.Number,
    /** The next check, or the next recurring wake. */
    nextAt: Schema.Number,
    expiresAt: Schema.optional(Schema.Number)
  })
])

export type SessionWait = typeof SessionWait.Type

/**
 * A shell command OpenCode runs for the session whose process tree listens on a port (a dev
 * server): nobody waits on it (Vltra checks the ports every few seconds).
 */
export const SessionService = Schema.Struct({
  id: Schema.String,
  command: Schema.String,
  ports: Schema.Array(Schema.Number)
})

export type SessionService = typeof SessionService.Type

/** A running `until` watch that will wake `sessionID`, as the plugin's `waits` reports it. */
export type RunningWatch = {
  readonly id: string
  readonly sessionID: string
  readonly label: string
  readonly recurring: boolean
  readonly started: number
  readonly nextAt: number
  readonly expiresAt: number | undefined
}

/** A running shell as OpenCode reports it. */
export type RunningShell = {
  readonly id: string
  readonly sessionID: string
  readonly command: string
  readonly started: number
  /** Its process, when OpenCode reports one (to find the ports its tree listens on). */
  readonly pid: number | undefined
}

export const SessionLinks = Schema.Struct({
  /** OpenCode's own web UI for this session. */
  web: Schema.String,
  /** `ocb://` URL handled by the Mac URL-scheme app. */
  terminal: Schema.String,
  /** Shell command that always works. */
  command: Schema.String
})

export type SessionLinks = typeof SessionLinks.Type

const rowFields = {
  id: Schema.String,
  parentID: Schema.optional(Schema.String),
  projectID: Schema.String,
  directory: Schema.String,
  title: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  cost: Schema.Number,
  /** Tokens its steps read or wrote anew (cache reads left out), subagents not included. */
  tokens: Schema.Number,
  created: Schema.Number,
  /** End of the latest run (OpenCode `time.idle`); identifies the run. */
  idle: Schema.optional(Schema.Number),
  outcome: Schema.optional(Outcome),
  /** Why the latest run was interrupted, when known (`inactivity`: "stopped by OpenCode"). */
  interrupt: Schema.optional(InterruptReason),
  /** Vltra's handled marker: the `idle` of the last run I handled (handled while `>= idle`). */
  handled: Schema.optional(Schema.Number),
  /**
   * When the latest run's snooze ends (its `metadata.vltra.snoozed` is for this run); a finished
   * row is out of the needs-me list until then (`isSnoozed`).
   */
  snoozedUntil: Schema.optional(Schema.Number),
  /** OpenCode's read marker; Vltra never derives state from it (only for mark viewed). */
  viewed: Schema.optional(Schema.Number),
  /**
   * The session's folder no longer exists on disk (e.g. a deleted worktree or scratch folder).
   * It counts as handled unless I reopened its latest run (`metadata.vltra.reopened`).
   */
  gone: Schema.Boolean,
  /** State from this session alone. */
  ownState: VltraState,
  /** State after rolling up descendants (blocked/working propagate to ancestors). */
  state: VltraState,
  running: Schema.Boolean,
  /** Latest scheduled retry of the current run (cleared by the next step). */
  retry: Schema.optional(RetryInfo),
  /** Live activity while running (see `SessionActivity`). */
  activity: Schema.optional(SessionActivity),
  /**
   * While running: the last step/tool/text activity (epoch ms), or when Vltra (re)connected if
   * nothing happened since. A working session quiet for `quietAfter` is stuck.
   */
  activityAt: Schema.optional(Schema.Number),
  /**
   * Recency for ordering: the latest start or activity while running, else `idle ?? created`.
   * Never OpenCode's `time.updated`, which metadata writes (handled markers) bump.
   */
  activeAt: Schema.Number,
  /**
   * What will wake this session's agent (scripts, `until` watches). With no run active, an
   * unhandled run that waits counts as working, not finished.
   */
  waits: Schema.Array(SessionWait),
  /** Services this session left running (shells listening on a port). */
  services: Schema.Array(SessionService),
  permissions: Schema.Array(PendingPermission),
  forms: Schema.Array(PendingForm),
  links: SessionLinks
}

/** A descendant (subagent) session, flattened under its root in depth-first order. */
export const VltraChildRow = Schema.Struct({
  ...rowFields,
  depth: Schema.Number
})

export type VltraChildRow = typeof VltraChildRow.Type

/** One row per root session. */
export const VltraRow = Schema.Struct({
  ...rowFields,
  /** Pending permissions and forms across the whole subtree. */
  pending: Schema.Struct({ permissions: Schema.Number, forms: Schema.Number }),
  children: Schema.Array(VltraChildRow)
})

export type VltraRow = typeof VltraRow.Type

export const WorktreeKind = Schema.Literals(['root', 'worktree', 'directory'])

export type WorktreeKind = typeof WorktreeKind.Type

export const VltraWorktree = Schema.Struct({
  directory: Schema.String,
  kind: WorktreeKind,
  rows: Schema.Array(VltraRow)
})

export type VltraWorktree = typeof VltraWorktree.Type

export const VltraProject = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  directory: Schema.String,
  worktrees: Schema.Array(VltraWorktree)
})

export type VltraProject = typeof VltraProject.Type

/**
 * Root rows by rolled-up state (needs me = blocked + finished). `finished` leaves out the snoozed
 * ones, which `snoozed` counts. `stuck` counts working rows that are retrying, quiet or wait on an
 * overdue watch; `waiting` those that only wait (scripts, `until` watches); both overlap `working`.
 * `subagents` counts descendant sessions (any depth) running now, not root rows.
 */
export const VltraCounts = Schema.Struct({
  blocked: Schema.Number,
  finished: Schema.Number,
  snoozed: Schema.Number,
  working: Schema.Number,
  stuck: Schema.Number,
  waiting: Schema.Number,
  subagents: Schema.Number,
  handled: Schema.Number
})

export type VltraCounts = typeof VltraCounts.Type

export const ConnectionStatus = Schema.Literals(['connecting', 'connected', 'disconnected'])

export type ConnectionStatus = typeof ConnectionStatus.Type

export const VltraConnection = Schema.Struct({
  status: ConnectionStatus,
  /** Epoch ms of the last status change. */
  since: Schema.Number,
  /** Consecutive failed connection attempts since the last successful connection. */
  failures: Schema.Number,
  url: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String)
})

export type VltraConnection = typeof VltraConnection.Type

/**
 * A launch's progress (DESIGN.md "Launcher and worktrees"): OpenCode provisions the worktree,
 * then Vltra creates the session and sends the task; `failed` at any step.
 */
export const LaunchStatus = Schema.Literals(['provisioning', 'creating-session', 'ready', 'failed'])

export type LaunchStatus = typeof LaunchStatus.Type

/**
 * A new worktree + session the launcher started, tracked in Vltra's memory (lost on restart).
 * Listed until dismissed, or for 10 minutes once ready.
 */
export const Launch = Schema.Struct({
  id: Schema.String,
  /** The repository's primary checkout. */
  repo: Schema.String,
  repoName: Schema.String,
  branch: Schema.String,
  task: Schema.String,
  status: LaunchStatus,
  /** The new worktree, once OpenCode returned it. */
  directory: Schema.optional(Schema.String),
  /** The new session, once created. */
  sessionID: Schema.optional(Schema.String),
  /** Why it failed (OpenCode's sanitized message). */
  error: Schema.optional(Schema.String),
  /** What a failure left behind (the worktree, the session), if anything. */
  preserved: Schema.optional(Schema.String),
  startedAt: Schema.Number,
  /** Last status change. */
  updatedAt: Schema.Number
})

export type Launch = typeof Launch.Type

/** `GET /api/vltra` body. */
export const VltraSnapshot = Schema.Struct({
  generatedAt: Schema.Number,
  connection: VltraConnection,
  counts: VltraCounts,
  projects: Schema.Array(VltraProject),
  /** Launches in progress, failed, or recently ready, oldest first. */
  launches: Schema.Array(Launch)
})

export type VltraSnapshot = typeof VltraSnapshot.Type

/** `vltra.changed` SSE payload: changed or added root rows, and removed root row ids. */
export const VltraChange = Schema.Struct({
  /** True for the first event of a stream; clients (re)load `GET /api/vltra` after it. */
  initial: Schema.Boolean,
  connection: VltraConnection,
  counts: VltraCounts,
  rows: Schema.Array(VltraRow),
  removed: Schema.Array(Schema.String),
  /** Every launch, when any changed (and in the initial event); absent otherwise. */
  launches: Schema.optional(Schema.Array(Launch))
})

export type VltraChange = typeof VltraChange.Type

/** One line of a session's recent transcript, as read from OpenCode. */
export const TranscriptEntry = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(['user', 'agent', 'tool', 'shell', 'error', 'note']),
  text: Schema.String,
  at: Schema.Number,
  /** Tool and shell entries: whether the call is still running, finished, or failed. */
  status: Schema.optional(Schema.Literals(['running', 'completed', 'error']))
})

export type TranscriptEntry = typeof TranscriptEntry.Type

/** The tail of a session's transcript, oldest first, and its latest final answer text. */
export const Transcript = Schema.Struct({
  entries: Schema.Array(TranscriptEntry),
  answer: Schema.optional(Schema.String)
})

export type Transcript = typeof Transcript.Type

export const FileChange = Schema.Struct({
  file: Schema.String,
  additions: Schema.Number,
  deletions: Schema.Number,
  status: Schema.Literals(['added', 'deleted', 'modified'])
})

export type FileChange = typeof FileChange.Type

export const ChangeTotals = Schema.Struct({
  files: Schema.Number,
  additions: Schema.Number,
  deletions: Schema.Number
})

export type ChangeTotals = typeof ChangeTotals.Type

/** `GET /api/vltra/sessions/:id/summary?idle=`: a finished run's answer excerpt and change totals. */
export const SessionSummary = Schema.Struct({
  sessionID: Schema.String,
  idle: Schema.Number,
  answer: Schema.optional(Schema.String),
  changes: Schema.optional(ChangeTotals)
})

export type SessionSummary = typeof SessionSummary.Type

/**
 * Who manages a linked worktree: `dotfiles` when it carries the dotfiles `worktrees` plugin's
 * ownership marker for its current branch (created by OpenCode/Vltra, retired through OpenCode),
 * `other` for Pi/Herdr and plain `git worktree add` checkouts (on a branch, retired through
 * `worktree-manage --unmarked`).
 */
export const WorktreeOwner = Schema.Literals(['dotfiles', 'other'])

export type WorktreeOwner = typeof WorktreeOwner.Type

/** A linked worktree of a repository, as git lists it. */
export const RepoWorktree = Schema.Struct({
  directory: Schema.String,
  /** Checked-out branch; absent when detached. */
  branch: Schema.optional(Schema.String),
  owner: WorktreeOwner
})

export type RepoWorktree = typeof RepoWorktree.Type

/** A git repository's primary checkout on the host and its linked worktrees. */
export const RepoCheckout = Schema.Struct({
  name: Schema.String,
  /** Canonical (real) path of the primary checkout. */
  directory: Schema.String,
  /** The primary checkout's branch; absent when detached. */
  branch: Schema.optional(Schema.String),
  worktrees: Schema.Array(RepoWorktree)
})

export type RepoCheckout = typeof RepoCheckout.Type

/**
 * A worktree branch's pull request, from `gh` on the host: `unknown` when the lookup failed (or is
 * still running), `none` when the branch has no PR.
 */
/** An issue a pull request closes (GitHub's closing references: "Closes #12", linked issues). */
export const ClosingIssue = Schema.Struct({ number: Schema.Number, url: Schema.String })

export type ClosingIssue = typeof ClosingIssue.Type

export const PullRequest = Schema.Struct({
  state: Schema.Literals(['unknown', 'none', 'open', 'merged', 'closed']),
  number: Schema.optional(Schema.Number),
  url: Schema.optional(Schema.String),
  /** The issues it closes, when it has any. */
  issues: Schema.optional(Schema.Array(ClosingIssue))
})

export type PullRequest = typeof PullRequest.Type

/** Root sessions in one checkout, by rolled-up state. */
export const SessionTally = Schema.Struct({
  blocked: Schema.Number,
  working: Schema.Number,
  finished: Schema.Number,
  handled: Schema.Number
})

export type SessionTally = typeof SessionTally.Type

const checkoutFields = {
  directory: Schema.String,
  sessions: SessionTally,
  /** The newest root session there (by `activeAt`): what opening the checkout resumes. */
  latestSession: Schema.optional(Schema.String),
  /** Latest agent activity of its root sessions. */
  activeAt: Schema.optional(Schema.Number)
}

export const LauncherWorktree = Schema.Struct({
  ...checkoutFields,
  branch: Schema.optional(Schema.String),
  owner: WorktreeOwner,
  pr: PullRequest
})

export type LauncherWorktree = typeof LauncherWorktree.Type

/**
 * A local branch no checkout uses (checked out in no worktree, the primary included, and not the
 * default branch): what retiring worktrees leaves behind. `onGitHub`: its tip is in a branch
 * origin has, or is (an ancestor of) the head of a PR for it, so deleting it loses nothing;
 * `unknown` while GitHub's PR heads load (or cannot be read). The list's word only: deleting
 * checks again on the server.
 */
export const LeftoverBranch = Schema.Struct({
  name: Schema.String,
  /** Its tip commit; deleting an only-local branch is refused once it moved. */
  tip: Schema.String,
  /** The tip's subject and committer time. */
  subject: Schema.String,
  committedAt: Schema.Number,
  onGitHub: Schema.Union([Schema.Boolean, Schema.Literal('unknown')]),
  /** Only-local ones: its commits on no origin branch and not in the default branch. */
  unique: Schema.optional(Schema.Number)
})

export type LeftoverBranch = typeof LeftoverBranch.Type

/**
 * One repository in the launcher: its primary checkout (`sessions`, `latestSession` and
 * `activeAt` are the primary's own; sessions in subfolders count too) and its linked worktrees.
 */
export const LauncherRepo = Schema.Struct({
  kind: Schema.Literal('repo'),
  ...checkoutFields,
  name: Schema.String,
  /** The primary checkout's branch (`main`); absent when detached. */
  branch: Schema.optional(Schema.String),
  /** OpenCode's project for the repository, when OpenCode has opened it. */
  projectID: Schema.optional(Schema.String),
  worktrees: Schema.Array(LauncherWorktree),
  /** Latest agent activity across the primary and every worktree (the launcher's order). */
  lastActivity: Schema.optional(Schema.Number),
  /**
   * Its leftover local branches, oldest commit last; absent without an `origin` remote (no branch
   * clean-up there) or when git could not be read. Optional, so older readers keep decoding.
   */
  branches: Schema.optional(Schema.Array(LeftoverBranch))
})

export type LauncherRepo = typeof LauncherRepo.Type

/**
 * A launcher root that is a plain folder (not git, no repositories in it): new sessions only, no
 * worktrees (`worktrees` stays empty, so readers of repositories need no special case).
 */
export const LauncherFolder = Schema.Struct({
  kind: Schema.Literal('folder'),
  ...checkoutFields,
  name: Schema.String,
  worktrees: Schema.Tuple([]),
  /** Its own `activeAt` (the launcher's order). */
  lastActivity: Schema.optional(Schema.Number)
})

export type LauncherFolder = typeof LauncherFolder.Type

export const LauncherEntry = Schema.Union([LauncherRepo, LauncherFolder])

export type LauncherEntry = typeof LauncherEntry.Type

/**
 * `GET /api/vltra/launcher`: repositories and plain folders by most recent agent activity, then by
 * name.
 */
export const LauncherList = Schema.Struct({
  generatedAt: Schema.Number,
  entries: Schema.Array(LauncherEntry)
})

export type LauncherList = typeof LauncherList.Type

/**
 * What happened to a local branch Vltra was asked to delete: `deleted`, or `kept` with why (it is
 * checked out, its commits are only on this machine, origin could not be fetched, ...).
 */
export const BranchOutcome = Schema.Union([
  Schema.Struct({ name: Schema.String, outcome: Schema.Literal('deleted') }),
  Schema.Struct({ name: Schema.String, outcome: Schema.Literal('kept'), reason: Schema.String })
])

export type BranchOutcome = typeof BranchOutcome.Type

/**
 * What happened to a retired checkout's test databases (Docker containers labelled with its path:
 * `dev.checkout`, o-o / yolk-sdk `test:pg`'s own labels) and named volumes (`dev.checkout`):
 * `removed`, `kept` when Docker could not remove some (counting the batch that failed), `unchecked` when
 * Docker could not be asked (so there may be none). `count` is the containers; `volumes` the named
 * volumes, absent with none.
 */
export const TestDatabases = Schema.Union([
  Schema.Struct({
    outcome: Schema.Literal('removed'),
    count: Schema.Number,
    volumes: Schema.optional(Schema.Number)
  }),
  Schema.Struct({
    outcome: Schema.Literal('kept'),
    count: Schema.Number,
    volumes: Schema.optional(Schema.Number),
    reason: Schema.String
  }),
  Schema.Struct({ outcome: Schema.Literal('unchecked'), reason: Schema.String })
])

export type TestDatabases = typeof TestDatabases.Type

/**
 * A retired worktree: what happened to its branch (deleted when GitHub has its commits); absent
 * when it was kept on request (Clean up deletes them together after) or no longer existed. Then
 * its test databases; absent when it had none (or the host has no Docker).
 */
export const RetiredWorktree = Schema.Struct({
  branch: Schema.optional(BranchOutcome),
  testDatabases: Schema.optional(TestDatabases)
})

export type RetiredWorktree = typeof RetiredWorktree.Type

/** The branch deletions, one outcome per branch asked, in order. */
export const BranchDeletions = Schema.Struct({ branches: Schema.Array(BranchOutcome) })

export type BranchDeletions = typeof BranchDeletions.Type

/** A branch suggestion: from the model, or the deterministic fallback slug. */
export const BranchSuggestion = Schema.Struct({
  branch: Schema.String,
  source: Schema.Literals(['model', 'fallback'])
})

export type BranchSuggestion = typeof BranchSuggestion.Type

// Vltra's JSON mutation routes (DESIGN.md "Vltra API"), for the terminal plugin: the same Effects
// and validation as the web's server actions. Request bodies are `EmptyRequest` (ids travel in the
// path), `LaunchInput` and `OpenCheckoutInput` (`launcher.ts`); every route answers `200` with its
// result below, or `ApiFailure` with a 4xx/5xx status.

/** Body of the mutation routes that take no input: `{}`. */
export const EmptyRequest = Schema.Struct({})

export type EmptyRequest = typeof EmptyRequest.Type

/** Error body of the JSON routes: the server actions' user-safe message. */
export const ApiFailure = Schema.Struct({ error: Schema.String })

export type ApiFailure = typeof ApiFailure.Type

export const MarkHandledOutcome = Schema.Literals(['handled', 'already-handled'])

export type MarkHandledOutcome = typeof MarkHandledOutcome.Type

export const ReopenOutcome = Schema.Literals(['reopened', 'not-handled'])

export type ReopenOutcome = typeof ReopenOutcome.Type

/** `POST /api/vltra/sessions/:id/handled`: `already-handled` when there was nothing to write. */
export const HandledResult = Schema.Struct({
  sessionID: Schema.String,
  outcome: MarkHandledOutcome
})

export type HandledResult = typeof HandledResult.Type

/** `POST /api/vltra/sessions/:id/reopen`: `not-handled` when there was no marker to remove. */
export const ReopenResult = Schema.Struct({ sessionID: Schema.String, outcome: ReopenOutcome })

export type ReopenResult = typeof ReopenResult.Type

/** `POST /api/vltra/launches`: the launch's id; its progress arrives in `launches`. */
export const LaunchStarted = Schema.Struct({ launchID: Schema.String })

export type LaunchStarted = typeof LaunchStarted.Type

/** `POST /api/vltra/launches/:id/dismiss`. */
export const LaunchDismissed = Schema.Struct({ launchID: Schema.String })

export type LaunchDismissed = typeof LaunchDismissed.Type

/**
 * `POST /api/vltra/checkouts/open` (and the `openCheckout` action): the checkout's latest root
 * session, or a new empty one (`created`).
 */
export const OpenedCheckout = Schema.Struct({ sessionID: Schema.String, created: Schema.Boolean })

export type OpenedCheckout = typeof OpenedCheckout.Type

/** One account's quota window in a usage pool. */
export const UsageWindow = Schema.Struct({
  account: Schema.String,
  label: Schema.String,
  left: Schema.Number,
  resetsAt: Schema.optional(Schema.Number)
})

export type UsageWindow = typeof UsageWindow.Type

/**
 * How much a pool has left, each reporting account counting 100%: two accounts at 6% and 100% are
 * `{ left: 106, capacity: 200 }`.
 */
export const UsageReading = Schema.Struct({
  /** Sum over the reporting accounts of what each has left of its longest window (weekly, Go's monthly). */
  left: Schema.Number,
  /** 100 per reporting account. */
  capacity: Schema.Number
})

export type UsageReading = typeof UsageReading.Type

/** A provider's subscription quota: Claude, Codex (pooled accounts), Go. */
export const UsagePool = Schema.Struct({
  provider: Schema.String,
  name: Schema.String,
  /** Absent when no account reports. */
  reading: Schema.optional(UsageReading),
  /** The first reset of the pool's accounts' headline windows (epoch ms); absent when none says. */
  resetAt: Schema.optional(Schema.Number),
  /** Some reading is the last good one (a refresh failed). */
  stale: Schema.Boolean,
  /**
   * The accounts the proxy currently routes this pool to (usually one). `windows` lists the serving
   * accounts by their headline window's reset, soonest first (these first on a tie), logged-out last.
   */
  activeAccounts: Schema.Array(Schema.String),
  /**
   * The accounts whose login expired: they serve nothing until someone logs in again, so they
   * count in neither `reading`, `resetAt` nor `stale`. Their last windows come last.
   */
  loggedOutAccounts: Schema.Array(Schema.String),
  windows: Schema.Array(UsageWindow)
})

export type UsagePool = typeof UsagePool.Type

/** `GET /api/vltra/usage`: the subscription quotas, one pool per provider. */
export const UsageSummary = Schema.Struct({ pools: Schema.Array(UsagePool) })

export type UsageSummary = typeof UsageSummary.Type

/** Load averages (`/proc/loadavg`): runnable tasks over 1, 5 and 15 minutes. */
export const HostLoad = Schema.Struct({
  one: Schema.Number,
  five: Schema.Number,
  fifteen: Schema.Number
})

export type HostLoad = typeof HostLoad.Type

/**
 * Pressure stall information over the last minute (`avg60`, %): `some`, the share of time at least
 * one task waited for the resource; `full`, every runnable task at once (absent when unreported).
 */
export const HostPressure = Schema.Struct({
  some: Schema.Number,
  full: Schema.optional(Schema.Number)
})

export type HostPressure = typeof HostPressure.Type

/** Used out of total, bytes. */
export const HostSpace = Schema.Struct({ used: Schema.Number, total: Schema.Number })

export type HostSpace = typeof HostSpace.Type

/**
 * Who waits on memory, by cgroup (PSI `some` over the last minute, `avg60`, %): OpenCode's service
 * (its server and the agents' shells) and Vltra, each absent when its cgroup is unknown.
 */
export const HostMemoryWaits = Schema.Struct({
  opencode: Schema.optional(Schema.Number),
  vltra: Schema.optional(Schema.Number)
})

export type HostMemoryWaits = typeof HostMemoryWaits.Type

/**
 * How far back the host panel's graph looks: 60 bars of 10 s, 30 s or a minute each, or the day's
 * 48 half-hours.
 */
export const HostRange = Schema.Literals(['10m', '30m', '1h', '24h'])

export type HostRange = typeof HostRange.Type

/** One bar of the graph: its average cores in use and memory (RAM + swap) in use, bytes. */
export const HostBucket = Schema.Struct({
  /** The bucket's start, epoch ms. */
  at: Schema.Number,
  cores: Schema.Number,
  memory: Schema.Number,
  /**
   * The load reached the cores: tasks queued for one (the samples' average load; the day's
   * half-hours, any of their minutes').
   */
  overloaded: Schema.Boolean,
  /** OpenCode or Vltra waited on memory past the limit at some point in it. */
  stalled: Schema.Boolean
})

export type HostBucket = typeof HostBucket.Type

/** A bucket that stood out, with the command using the most CPU in it (`models:check`). */
export const HostSpike = Schema.Struct({
  at: Schema.Number,
  command: Schema.String,
  /** That command's cores over the bucket. */
  cores: Schema.Number
})

export type HostSpike = typeof HostSpike.Type

/**
 * The sampler's last `range` in `count` buckets of `bucket` ms (60, the day's 48 half-hours).
 * Buckets with no sample are left out; `since` is the oldest sample (the day's: minute) in the
 * range, `memoryTotal` RAM + swap.
 */
export const HostHistory = Schema.Struct({
  range: HostRange,
  bucket: Schema.Number,
  count: Schema.Number,
  since: Schema.Number,
  memoryTotal: Schema.Number,
  buckets: Schema.Array(HostBucket),
  /** At most two, the largest first. */
  spikes: Schema.Array(HostSpike)
})

export type HostHistory = typeof HostHistory.Type

/**
 * `GET /api/vltra/host`: the machine Vltra, OpenCode and the agents share. `memory` is RAM in use
 * (total less what is available); `swap` absent without swap; `disk` the launcher roots'
 * filesystem, its total what is usable without the root reserve (as `df`'s Use%); `memoryWaits`
 * absent without cgroup v2 PSI. Every optional part is absent when the kernel does not report it.
 * The last hour is not here: only the open panel draws it (`HostUsage.history`).
 */
export const HostSummary = Schema.Struct({
  hostname: Schema.String,
  cores: Schema.Number,
  /** Seconds since boot. */
  uptime: Schema.Number,
  load: HostLoad,
  cpuPressure: Schema.optional(HostPressure),
  memory: Schema.optional(HostSpace),
  swap: Schema.optional(HostSpace),
  memoryPressure: Schema.optional(HostPressure),
  memoryWaits: Schema.optional(HostMemoryWaits),
  disk: Schema.optional(HostSpace)
})

export type HostSummary = typeof HostSummary.Type

/**
 * What a command is, from its command line (`HostKind` rules in `host-usage.ts`): model checkers,
 * tests and e2e runs, browsers, dev servers, builds and checks, databases, services, the rest.
 */
export const HostKind = Schema.Literals([
  'model-check',
  'test',
  'browser',
  'dev-server',
  'build',
  'database',
  'ci',
  'service',
  'other'
])

export type HostKind = typeof HostKind.Type

/** One kind's share of the machine: cores, memory (RAM + swap), bytes. */
export const HostShare = Schema.Struct({
  kind: HostKind,
  cores: Schema.Number,
  memory: Schema.Number
})

export type HostShare = typeof HostShare.Type

/**
 * One command (a leaf cgroup: an agent's pnpm command, a browser, a container), or several alike
 * in one place (`instances`).
 */
export const HostCommand = Schema.Struct({
  kind: HostKind,
  /** `pnpm models:check`, `next-server`, `chrome`. */
  command: Schema.String,
  instances: Schema.Number,
  /** Browsers it started (`+ 4 Chromes`); 0 for browsers themselves. */
  browsers: Schema.Number,
  /** The subagent working there, when it is not the track's root session. */
  agent: Schema.optional(Schema.String),
  cores: Schema.Number,
  /** RAM + swap, bytes. */
  memory: Schema.Number,
  /** How long it has run, seconds (the longest of its instances). */
  age: Schema.optional(Schema.Number),
  /** Its tasks' memory stall over the last 10 s (PSI `some`, %; the largest of its instances). */
  memoryWait: Schema.Number,
  /** Where it runs: a checkout (repo, branch), else a folder; none when hidden. */
  repo: Schema.optional(Schema.String),
  branch: Schema.optional(Schema.String),
  directory: Schema.optional(Schema.String)
})

export type HostCommand = typeof HostCommand.Type

/**
 * Who uses the machine: an OpenCode root session's track (its subagents' commands too), or, with
 * no session there, the place itself.
 */
export const HostGroup = Schema.Struct({
  /** What a group with no session is besides its place: `OpenCode shell` (its shell tool's command). */
  label: Schema.optional(Schema.String),
  session: Schema.optional(
    Schema.Struct({ id: Schema.String, title: Schema.optional(Schema.String) })
  ),
  repo: Schema.optional(Schema.String),
  branch: Schema.optional(Schema.String),
  directory: Schema.optional(Schema.String),
  /** Its sessions working now (the root and its subagents). */
  working: Schema.Number,
  cores: Schema.Number,
  memory: Schema.Number,
  /** Heaviest first. */
  commands: Schema.Array(HostCommand)
})

export type HostGroup = typeof HostGroup.Type

/** A part of the services: how many, their memory and cores. */
export const HostTally = Schema.Struct({
  count: Schema.Number,
  cores: Schema.Number,
  memory: Schema.Number
})

export type HostTally = typeof HostTally.Type

/** What belongs to no session: OpenCode, Vltra, idle test databases, other services. */
export const HostServices = Schema.Struct({
  opencode: Schema.optional(HostTally),
  vltra: Schema.optional(HostTally),
  databases: HostTally,
  others: HostTally
})

export type HostServices = typeof HostServices.Type

/** Local reservations survive GitHub completion until the slot recycles. */
export const CiSlots = Schema.Struct({
  occupied: Schema.Int,
  abandoned: Schema.Int,
  stopping: Schema.Int,
  paused: Schema.Boolean
})

export const CiStatus = Schema.Struct({
  slots: CiSlots,
  pressure: Schema.optional(
    Schema.Struct({
      io: Schema.Number,
      memory: Schema.Number,
      throttled: Schema.Boolean
    })
  )
})

export type CiStatus = typeof CiStatus.Type

/**
 * `GET /api/vltra/host/usage`: the sampler's latest sample (every 10 s) by who: the whole machine's
 * cores in use, each kind's share, the sessions' tracks and places heaviest first, the services,
 * the leftovers (commands running over an hour with no session working there), and the graph's
 * range.
 */
export const HostUsage = Schema.Struct({
  /** When it was sampled, epoch ms. */
  at: Schema.Number,
  /** Cores in use, the whole machine (the root cgroup's CPU over the last interval). */
  cores: Schema.Number,
  /** Largest first by cores. */
  kinds: Schema.Array(HostShare),
  groups: Schema.Array(HostGroup),
  ci: Schema.optional(CiStatus),
  services: HostServices,
  leftovers: Schema.Array(HostCommand),
  /** How long reading the cgroups took, ms. */
  cost: Schema.Number,
  /** The graph's range asked for (`?range=`), by bucket; absent from `hostUsage` itself. */
  history: Schema.optional(HostHistory)
})

export type HostUsage = typeof HostUsage.Type

/** A browser that gets Vltra's notifications (Web Push), as Settings lists it. */
export const PushDevice = Schema.Struct({
  /** Derived from its push endpoint, which never leaves the server. */
  id: Schema.String,
  /** `iPhone · app`, `Mac · Chrome`: the browser that turned them on says. */
  label: Schema.String,
  createdAt: Schema.Number
})

export type PushDevice = typeof PushDevice.Type

/** `GET /api/vltra/notifications`: the key browsers subscribe with, and every subscribed device. */
export const PushSettings = Schema.Struct({
  /** The VAPID public key (URL-safe base64), `applicationServerKey` for `pushManager.subscribe`. */
  publicKey: Schema.String,
  devices: Schema.Array(PushDevice)
})

export type PushSettings = typeof PushSettings.Type

/**
 * The user's own settings, one set for every device (`settings.json`): the shortcuts that differ
 * from the defaults (`Keymap.ts`; action → `event.key` for keys after the leader, `event.code` for `⌘`
 * chords) and when snoozed sessions come back (`HH:MM`, unset = 09:00).
 */
export const VltraSettings = Schema.Struct({
  keymap: Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(40))),
  wakeTime: Schema.optional(Schema.String.check(Schema.isPattern(/^\d{2}:\d{2}$/)))
})

export type VltraSettings = typeof VltraSettings.Type

export const defaultSettings: VltraSettings = { keymap: {} }

/** Tokens as OpenCode records them per assistant step (cache reads dwarf the rest). */
export const TokenCounts = Schema.Struct({
  input: Schema.Number,
  output: Schema.Number,
  reasoning: Schema.Number,
  cacheRead: Schema.Number,
  cacheWrite: Schema.Number
})

export type TokenCounts = typeof TokenCounts.Type

/** Tool calls by status: `unfinished` were still running (or never ended) when read. */
export const ToolTotals = Schema.Struct({
  calls: Schema.Number,
  succeeded: Schema.Number,
  failed: Schema.Number,
  unfinished: Schema.Number
})

export type ToolTotals = typeof ToolTotals.Type

/** One tool's calls by status (`ToolTotals` per tool name). */
export const ToolUsage = Schema.Struct({
  name: Schema.String,
  calls: Schema.Number,
  succeeded: Schema.Number,
  failed: Schema.Number,
  unfinished: Schema.Number
})

export type ToolUsage = typeof ToolUsage.Type

/** One model's share: `provider/model`, with `#variant` when the step named one. */
export const ModelUsage = Schema.Struct({
  model: Schema.String,
  steps: Schema.Number,
  tokens: TokenCounts
})

export type ModelUsage = typeof ModelUsage.Type

/**
 * OpenCode's activity in a time range (`GET /api/experimental/session/stats`), counted from the
 * messages created in it: prompts (root sessions' user messages), steps (assistant messages) and
 * their tokens, tool calls. Every field adds up across ranges, so a range's numbers are the sum of
 * its buckets'. `tools` per tool only when asked for in detail.
 */
export const SessionStats = Schema.Struct({
  from: Schema.Number,
  to: Schema.Number,
  prompts: Schema.Number,
  steps: Schema.Number,
  tokens: TokenCounts,
  toolTotals: ToolTotals,
  tools: Schema.Array(ToolUsage),
  models: Schema.Array(ModelUsage)
})

export type SessionStats = typeof SessionStats.Type

/** A Stats chart's bucket size: hours up to two days, days up to 92, then weeks (from Monday). */
export const StatsUnit = Schema.Literals(['hour', 'day', 'week'])

export type StatsUnit = typeof StatsUnit.Type

/** One bar of the Stats charts: `[start, end)`, clipped to the range. */
export const StatsBucket = Schema.Struct({
  start: Schema.Number,
  end: Schema.Number,
  prompts: Schema.Number,
  steps: Schema.Number,
  tokens: TokenCounts,
  tools: ToolTotals,
  models: Schema.Array(ModelUsage)
})

export type StatsBucket = typeof StatsBucket.Type

/**
 * Days (or, for ranges by the week, weeks) with any step, and the longest run of consecutive ones
 * in the range, in the report's zone.
 */
export const StatsActivity = Schema.Struct({
  unit: Schema.Literals(['day', 'week']),
  active: Schema.Number,
  streak: Schema.Number
})

export type StatsActivity = typeof StatsActivity.Type

/** The whole range: its buckets summed (tools per tool name, models per model), and activity. */
export const StatsTotals = Schema.Struct({
  prompts: Schema.Number,
  steps: Schema.Number,
  tokens: TokenCounts,
  toolTotals: ToolTotals,
  tools: Schema.Array(ToolUsage),
  models: Schema.Array(ModelUsage),
  activity: StatsActivity
})

export type StatsTotals = typeof StatsTotals.Type

/** The period before the range (`[from, to)`), summed, for the tiles' change. */
export const StatsPrevious = Schema.Struct({
  from: Schema.Number,
  to: Schema.Number,
  prompts: Schema.Number,
  steps: Schema.Number,
  tokens: TokenCounts,
  toolTotals: ToolTotals
})

export type StatsPrevious = typeof StatsPrevious.Type

/**
 * `GET /api/vltra/stats`: OpenCode's stats per bucket in the browser's time zone and the range's
 * totals (the buckets summed). `from` is OpenCode's first message for "all time".
 */
export const StatsReport = Schema.Struct({
  from: Schema.Number,
  to: Schema.Number,
  unit: StatsUnit,
  timezone: Schema.String,
  totals: StatsTotals,
  /**
   * The same length of whole periods just before (the 24 hours before, from the hour; the same
   * number of days before the first); none for all time.
   */
  previous: Schema.optional(StatsPrevious),
  buckets: Schema.Array(StatsBucket)
})

export type StatsReport = typeof StatsReport.Type

/** Prompts sent in one hour of the range (the first and last hours clipped to it). */
export const HourActivity = Schema.Struct({ start: Schema.Number, prompts: Schema.Number })

export type HourActivity = typeof HourActivity.Type

/**
 * `GET /api/vltra/stats/hours`: prompts per hour, for the time-of-day charts; `TooLong` past 31
 * days (and for all time), where one OpenCode call per hour would cost too much.
 */
export const HoursRead = Schema.TaggedStruct('Hours', {
  from: Schema.Number,
  to: Schema.Number,
  timezone: Schema.String,
  hours: Schema.Array(HourActivity)
})

export const HoursTooLong = Schema.TaggedStruct('TooLong', {})

export const StatsHours = Schema.Union([HoursRead, HoursTooLong])

export type StatsHours = typeof StatsHours.Type

/** One bar of all projects' prompts. */
export const PromptBucket = Schema.Struct({
  start: Schema.Number,
  end: Schema.Number,
  prompts: Schema.Number
})

export type PromptBucket = typeof PromptBucket.Type

/** One OpenCode project's prompts per bar. */
export const ProjectPromptSeries = Schema.Struct({
  projectID: Schema.String,
  prompts: Schema.Array(Schema.Number)
})

export type ProjectPromptSeries = typeof ProjectPromptSeries.Type

/**
 * `GET /api/vltra/stats/projects`: prompts per bar for all projects and for the three projects
 * with most sessions active in the range (most first; Vltra's session list, an approximation of
 * prompts), whatever `?project=`; the rest is the difference.
 */
export const PromptsByProject = Schema.Struct({
  from: Schema.Number,
  to: Schema.Number,
  unit: StatsUnit,
  timezone: Schema.String,
  buckets: Schema.Array(PromptBucket),
  projects: Schema.Array(ProjectPromptSeries)
})

export type PromptsByProject = typeof PromptsByProject.Type

/** One of the user's pull requests that was merged (epoch ms). */
export const MergedPullRequest = Schema.Struct({
  repo: Schema.String,
  number: Schema.Number,
  createdAt: Schema.Number,
  mergedAt: Schema.Number
})

export type MergedPullRequest = typeof MergedPullRequest.Type

/**
 * `GET /api/vltra/stats/github` (same range; `?project=` is ignored): the user's pull requests
 * merged in the range, in any repository, and how many in the period before, as the report's
 * (none for all time, which starts at OpenCode's first message like the report).
 */
export const MergedPulls = Schema.Struct({
  from: Schema.Number,
  to: Schema.Number,
  pulls: Schema.Array(MergedPullRequest),
  previous: Schema.optional(Schema.Number)
})

export type MergedPulls = typeof MergedPulls.Type
