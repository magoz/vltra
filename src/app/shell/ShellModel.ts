import { agentsSections } from '#domain/Board'
import type { RowOverride } from '#domain/Board'
import { HostRange, VltraRow } from '#domain/Vltra'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { LauncherRequest } from '../launches/Launcher.ts'
import { ProjectsFields, WorktreeStageSchema } from '../projects/ProjectsModel.ts'
import { AppRoute } from '../routes.ts'
import { StatsSample } from '../stats/StatsSample.ts'
import { StatsPeriodSchema } from '#domain/StatsPeriod'

// The shell's state and messages (`Shell.ts`), apart so its views (`agents/`) can name them.

/** An optimistic Done / Undo / Reopen / Snooze / Wake (`#domain/Board`'s `RowOverride`). */
export const RowOverrideSchema = Schema.Union([
  Schema.Struct({ target: Schema.Literal('handled'), base: VltraRow }),
  Schema.Struct({ target: Schema.Literal('finished'), base: VltraRow }),
  Schema.Struct({ target: Schema.Literal('snoozed'), until: Schema.Number, base: VltraRow }),
  Schema.Struct({ target: Schema.Literal('awake'), base: VltraRow })
])

export const AgentsSectionSchema = Schema.Literals(agentsSections)

/** A write to a session (`Sessions`); its result reaches `update` as `*WriteSession`. */
export const SessionWrite = UiSchema.TaggedEnum({
  MarkHandled: {},
  Reopen: {},
  Snooze: { until: Schema.Number },
  Unsnooze: {}
})

export type SessionWrite = typeof SessionWrite.Type

/** What a toast's Undo runs, by the toast's id. */
export const UndoSchema = Schema.Struct({
  sessionID: Schema.String,
  /** Undo of Done (reopen), of a first snooze (wake), of a resnooze (back to `until`). */
  undo: Schema.Literals(['reopen', 'unsnooze', 'resnooze']),
  until: Schema.optional(Schema.Number)
})

export type Undo = typeof UndoSchema.Type

export const CursorSchema = Schema.Struct({
  key: Schema.String,
  index: Schema.Number,
  under: Schema.NullOr(Schema.String)
})

/** The one page's route (`AppRoute`'s `Dashboard`). */
export const DashboardRouteSchema = AppRoute.subset(['Dashboard'])

/** Where the user was when a launch started (`seen`: the launch showed up in the live vltra). */
export const AwaitedLaunchSchema = Schema.Struct({
  id: Schema.String,
  seen: Schema.Boolean,
  selected: Schema.NullOr(Schema.String),
  screen: Schema.String
})

/** The phone's meter sheets: the usage left, the host's load, the box's merges. */
export const MeterSheetSchema = Schema.Literals(['usage', 'host', 'merges'])

export const ShellModel = Schema.Struct({
  route: DashboardRouteSchema,
  /** The clock (30 s), `null` until its first reading. */
  now: Schema.NullOr(Schema.Number),
  /** Each launch's clock (1 s) while one is being set up. */
  launchesNow: Schema.NullOr(Schema.Number),
  overrides: Schema.ReadonlyMap(Schema.String, RowOverrideSchema),
  undos: Schema.ReadonlyMap(Schema.String, UndoSchema),
  /**
   * The tab whose history entry Vltra pushed to open a session (`use-selected-session.ts`): only
   * there is going back the way to close it.
   */
  pushedOn: Schema.NullOr(Schema.String),
  /** The keys' stop on a docked header (`#domain/AgentsCursor`). */
  cursor: Schema.NullOr(CursorSchema),
  openSection: Schema.NullOr(AgentsSectionSchema),
  filterOpen: Schema.Boolean,
  /** The session the snooze picker is open for. */
  snoozing: Schema.NullOr(Schema.String),
  /** The open session, once Vltra listed it (closed when it leaves the list). */
  listedOpen: Schema.NullOr(Schema.String),
  /** Confirmed by Create or a ready launch, before the live list catches up. */
  createdSession: Schema.NullOr(Schema.String),
  /** Counts toasts, so each error toast has an id of its own. */
  toasts: Schema.Number,
  /** When the leader was pressed (its key's `timeStamp`), until a key ends it. */
  leaderAt: Schema.NullOr(Schema.Number),
  /** The shortcuts dialog (`?`, `⌘/`). */
  helpOpen: Schema.Boolean,
  /** The installed app's window (`display-mode` standalone, window controls overlay). */
  appWindow: Schema.Struct({ standalone: Schema.Boolean, overlay: Schema.Boolean }),
  /** The live stream was live at its last word: a new connect checks for a deploy. */
  linked: Schema.Boolean,
  /** A deploy is waiting for the page to hide (the user might be typing): its toast shows. */
  updateWaiting: Schema.Boolean,
  /** Launches whose dismissal is on its way (their × waits). */
  dismissing: Schema.ReadonlySet(Schema.String),
  /** The keyboard's focus is on a link or a button: Enter is that control's. */
  controlFocused: Schema.Boolean,
  /** The header's host panel shows (who uses the host is read only then). */
  hostPanelOpen: Schema.Boolean,
  /** How many times it opened: each open reads who uses the host afresh. */
  hostPanelOpens: Schema.Number,
  /** The host graph's range (`10m`…`24h`), kept for this browser. */
  hostRange: HostRange,
  /** The page lays out for the phone (below `lg`, `phoneQuery`). */
  phone: Schema.Boolean,
  /** The phone's meter sheet that shows: every account's windows, the host panel, or the merges. */
  meterSheet: Schema.NullOr(MeterSheetSchema),
  /** The launcher, while open: what it opened on. */
  launcher: Schema.NullOr(LauncherRequest),
  /** How many times it opened: each opening starts from its request. */
  launcherOpens: Schema.Number,
  /** A launch started here: its session opens once ready unless the user moved on meanwhile. */
  awaitedLaunch: Schema.NullOr(AwaitedLaunchSchema),
  /** Settings records a shortcut: every key is its recorder's, so the shell's keys stand down. */
  recordingKey: Schema.Boolean,
  /** The live vltra and clock as Stats draws them, taken when its data changes (`StatsSample`). */
  statsSample: Schema.NullOr(StatsSample),
  ...ProjectsFields
})

export type ShellModel = typeof ShellModel.Type

export type MeterSheet = typeof MeterSheetSchema.Type

/** What a key does (`ShellKeys.ts`): Agents' keys, the chat's, the tabs', the shell's. */
export const ShellKey = Schema.Literals([
  'down',
  'up',
  'enter',
  'done',
  'snooze',
  'filter',
  'escape',
  'insert',
  'scrollUp',
  'scrollDown',
  'scrollEnd',
  'help',
  'new',
  'goAgents',
  'goProjects',
  'goStats',
  'goSettings',
  'shorterRange',
  'longerRange'
])

export type ShellKey = typeof ShellKey.Type

export const ShellMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: DashboardRouteSchema },
  ChangedLive: {},
  TickedClock: { now: Schema.Number },
  TickedLaunchClock: { now: Schema.Number },
  ClickedSession: { sessionID: Schema.String },
  ClickedDone: { sessionID: Schema.String },
  ClickedSnooze: { sessionID: Schema.String },
  ClickedReopen: { sessionID: Schema.String },
  ClickedWake: { sessionID: Schema.String },
  ClickedSection: { section: AgentsSectionSchema },
  ClickedNewSession: {},
  PickedProjectFilter: { project: Schema.NullOr(Schema.String) },
  RequestedOpenProjectFilter: {},
  RequestedCloseProjectFilter: {},
  PressedKey: { key: ShellKey },
  PressedSessionKey: { index: Schema.Number },
  PressedLeader: { at: Schema.Number },
  EndedLeader: {},
  RequestedCloseShortcutsDialog: {},
  ChangedAppWindow: { mode: Schema.Literals(['standalone', 'overlay']), matches: Schema.Boolean },
  CheckedVersion: { build: Schema.NullOr(Schema.String) },
  CheckedPageBusy: { busy: Schema.Boolean },
  HidPage: {},
  OpenedNotification: { url: Schema.String },
  ChangedStoredSection: { section: Schema.NullOr(AgentsSectionSchema) },
  MovedFocus: { onControl: Schema.Boolean },
  RequestedOpenHostPanel: {},
  RequestedCloseHostPanel: {},
  PickedHostRange: { range: HostRange },
  RequestedHostSession: { sessionID: Schema.String },
  ChangedStoredHostRange: { range: HostRange },
  ChangedLayout: { phone: Schema.Boolean },
  ClickedMeters: { sheet: MeterSheetSchema },
  RequestedCloseMeterSheet: {},
  RequestedCopyLink: { sessionID: Schema.String },
  CopiedLink: { copied: Schema.Boolean },
  /** Opens the launcher on `request` (`c`, `⌘K`, `+ New session`, a project's New worktree…). */
  RequestedLauncher: { request: LauncherRequest },
  RequestedCloseLauncher: {},
  StartedLauncherSession: { sessionID: Schema.String, place: Schema.String },
  FailedLauncherSession: { message: Schema.String },
  LaunchedWorktree: { launchID: Schema.String, branch: Schema.String },
  ClickedDismissLaunch: { id: Schema.String },
  SucceededDismissLaunch: { id: Schema.String },
  FailedDismissLaunch: { id: Schema.String, message: Schema.String },
  ChoseSnoozeDialog: { until: Schema.Number },
  RequestedCloseSnoozeDialog: {},
  RequestedCloseSessionPanel: {},
  FollowedSessionPanel: { sessionID: Schema.String },
  SucceededWriteSession: { sessionID: Schema.String },
  FailedWriteSession: {
    sessionID: Schema.String,
    target: Schema.String,
    failure: Schema.String,
    message: Schema.String,
    toast: Schema.NullOr(Schema.String)
  },
  PressedToastAction: { id: Schema.String },
  /** A tab's toast (Settings' failures, `Test sent`). */
  RequestedToast: {
    type: Schema.Literals(['message', 'error']),
    title: Schema.String,
    description: Schema.optional(Schema.String)
  },
  ChangedRecordingKey: { recording: Schema.Boolean },
  LeftOpenSession: { sessionID: Schema.String },
  // Stats (`stats/`): its range, its reads answering.
  PickedStatsPeriod: { period: StatsPeriodSchema },
  AnsweredStatsRead: {},
  // Projects (`projects/`): the list, a project's page, its confirmations.
  TypedProjectQuery: { text: Schema.String },
  /** A key in the desktop's `Find a project` (the arrows step, Enter and Escape leave it). */
  PressedProjectSearchKey: { key: Schema.Literals(['down', 'up', 'enter', 'escape']) },
  ClickedQuietProjects: {},
  /** A project's row: selected in place (desktop), or its page pushed (phone). */
  ClickedProject: { project: Schema.String },
  ClickedFindProjects: {},
  ClickedStopFindingProjects: {},
  /** The phone's back from a project's page to the list. */
  RequestedCloseProject: {},
  ClickedProjectNewSession: { directory: Schema.String, place: Schema.String },
  ClickedProjectStage: { project: Schema.String, stage: WorktreeStageSchema },
  ClickedProjectMenu: {},
  /** The desktop `⋯` menu closes (only it: a pick may have opened a confirmation). */
  RequestedCloseProjectMenu: {},
  PickedProjectMenu: { value: Schema.Literals(['agents', 'delete']) },
  ClickedRetireWorktree: { directory: Schema.String },
  ClickedCleanUp: {},
  ClickedCleanUpOldBranches: {},
  ClickedRetireAll: { stage: Schema.Literals(['idle', 'review']) },
  ClickedDeleteLocalBranches: {},
  ToggledProjectCheck: { key: Schema.String },
  UnfoldedProjectChecks: { list: Schema.String },
  RequestedCloseProjectDialog: {},
  ConfirmedProjectDialog: {},
  /** A project write ended: its toast (`ok`: success, else error); the launcher's list read again. */
  FinishedProjectWrite: { text: Schema.String, ok: Schema.Boolean },
  ClickedProjectDone: {},
  TypedProjectDoneQuery: { text: Schema.String },
  ClickedMoreProjectDone: {}
})

export type ShellMessage = typeof ShellMessage.Type

/** Checks the Schema's type against the domain's (a compile error if they drift). */
export const asRowOverride = (override: typeof RowOverrideSchema.Type): RowOverride => override
