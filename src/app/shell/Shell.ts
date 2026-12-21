import { needsYouList, nextNeedsMe } from '#domain/Board'
import type { AgentsSection, RowChange } from '#domain/Board'
import { steppedIndex } from '#domain/AgentsCursor'
import { linkStatus } from '#domain/LinkStatus'
import { needYouCount } from '#domain/CountLine'
import { countRows, isSnoozed } from '#domain/SessionState'
import { HostRange } from '#domain/Vltra'
import type { VltraScreen } from '#domain/VltraHref'
import { wakeText } from '#domain/SnoozeTime'
import { Clock, Duration, Effect, Equal, Layer, Option, Predicate, Schema, Stream } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { AsyncResult } from 'effect/reactivity'
import { Command, Component, Mount, QueryPersistence, Router, Subscription } from 'effect/ui'
import { HtmlSubscription } from 'effect/ui/html'
import type { Html } from 'effect/ui/html'
import { AgentsTab } from '../agents/AgentsTab.ts'
import { appWindowQueries } from '../keys/InstalledApp.ts'
import { Launches } from '../launches/services/Launches.ts'
import { Page } from '../page/Page.ts'
import { LauncherDialogLazy, SettingsPageLazy, ShortcutsDialogLazy } from '../Pages.ts'
import { followLaunch } from '../launches/AwaitLaunch.ts'
import { LaunchWorktree, LauncherRequest, StartSession } from '../launches/Launcher.ts'
import { BrowserPush } from '../push/services/BrowserPush.ts'
import { MergesIndicator, MergesSheet, mergesRead } from '../components/MergesIndicator.ts'
import { HostLoad, hostUsageRead } from '../components/HostLoad.ts'
import { UsageLine } from '../components/UsageLine.ts'
import { HeaderConnection } from '../components/HeaderConnection.ts'
import { HostSheet, UsageSheet } from '../components/UsageMeters.ts'
import { BottomTabs, VltraHeader } from '../components/VltraHeader.ts'
import { cn } from '../kit/ClassNames.ts'
import { TrackSwipes } from '../kit/Swipe.ts'
import type { PhoneMeters } from '../agents/AgentsPhone.ts'
import { ToastActions } from '../kit/ToastAction.ts'
import { FollowVltra } from '../queries/FollowVltra.ts'
import { GetMerges } from '../queries/GetMerges.ts'
import { GetHost } from '../queries/GetHost.ts'
import { GetHostUsage } from '../queries/GetHostUsage.ts'
import { GetLauncherList } from '../queries/GetLauncherList.ts'
import { GetNotifications } from '../queries/GetNotifications.ts'
import { GetRunSummary } from '../queries/GetRunSummary.ts'
import { GetSettings } from '../queries/GetSettings.ts'
import { phoneQuery } from '../page/PhoneLayout.ts'
import { GetUsage } from '../queries/GetUsage.ts'
import {
  AppRoute,
  dashboardTo,
  periodOf,
  projectOf,
  screenOf,
  withPeriod,
  withProject,
  withSession
} from '../routes.ts'
import type { DashboardRoute } from '../routes.ts'
import { inChat, OpenChat } from '../sessions/ChatFrame.ts'
import { warmRune } from '../sessions/RunePane.ts'
import { CheckPairing, PairChat, ToggleTerminal } from '../sessions/components/SessionPanel.ts'
import { Sessions } from '../sessions/services/Sessions.ts'
import {
  LoadPush,
  MoveLegacyWakeTime,
  RemovePushDevice,
  SaveSettings,
  SendTestPush,
  TurnPushOff,
  TurnPushOn
} from '../settings/Settings.ts'
import { UserSettings } from '../settings/services/UserSettings.ts'
import { Vltra } from '../vltra/services/Vltra.ts'
import { StatsReads } from '../stats/services/StatsReads.ts'
import { statsSampleOf, StatsTab } from '../stats/StatsTab.ts'
import { StatsPeriod, steppedPreset } from '#domain/StatsPeriod'
import { projectsInit } from '../projects/ProjectsModel.ts'
import {
  CleanUpOldBranches,
  CleanUpProject,
  DeleteLocalBranches,
  DeleteProjectSessions,
  RetireProjectWorktree,
  StartProjectSession
} from '../projects/Projects.ts'
import { ProjectsTab } from '../projects/ProjectsTab.ts'
import { BranchCleanupDialog } from '../projects/ProjectDialogs.ts'
import { branchCount, branchGroups } from '../projects/ProjectsState.ts'
import { projectsKey, projectsUpdate } from '../projects/ProjectsUpdate.ts'
import { Projects } from '../projects/services/Projects.ts'
import { CloseToast, ReloadLauncherList, ShowToast } from './ShellCommands.ts'
import { ShellDef } from './ShellDef.ts'
import { AgentsSectionSchema, SessionWrite, ShellMessage } from './ShellModel.ts'
import type { ShellKey, ShellModel, Undo } from './ShellModel.ts'
import { capturedKeyMessage, doneTarget, pressedKeyMessage, snoozeTarget } from './ShellKeys.ts'
import type { KeyContext } from './ShellKeys.ts'
import { hostRangeKey, storedHostRange } from './HostRangeStore.ts'
import { openSectionKey, sectionOf } from './OpenSection.ts'
import { onAgents, shellState } from './ShellState.ts'
import type { ShellState } from './ShellState.ts'

/** How often the clock is read again (ages, stuck rows, snoozes waking). */
export const clockTick = Duration.seconds(30)

/** How long the Done and Snoozed toasts (and their Undo) stay up. */
export const undoWindow = 6000

/** How long a session that left Vltra's list keeps its panel (an archive in the chat). */
export const goneGrace = Duration.seconds(1)

const clockTicks = (interval: Duration.Input) =>
  Stream.tick(interval).pipe(Stream.mapEffect(() => Clock.currentTimeMillis))

/**
 * A write to a session (`Sessions`), queued per session, so an Undo runs after the write it
 * undoes. Its result is the shell's: a failure drops the optimistic override it showed (`target`),
 * closes its toast and says why (`failure: <the server's words>`).
 */
export class WriteSession extends Command.Service<WriteSession>()('sessions/WriteSession', {
  args: {
    sessionID: Schema.String,
    write: SessionWrite,
    target: Schema.String,
    failure: Schema.String,
    toast: Schema.NullOr(Schema.String)
  },
  success: ShellMessage,
  mode: 'queue',
  group: ['sessionID']
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sessions = yield* Sessions

      return ({ sessionID, write, target, failure, toast }) =>
        SessionWrite.match(write, {
          MarkHandled: () => Effect.asVoid(sessions.markHandled(sessionID)),
          Reopen: () => Effect.asVoid(sessions.reopen(sessionID)),
          Snooze: ({ until }) => sessions.snooze(sessionID, until),
          Unsnooze: () => sessions.unsnooze(sessionID)
        }).pipe(
          Effect.match({
            onSuccess: () => ShellMessage.SucceededWriteSession({ sessionID }),
            onFailure: ({ message }) =>
              ShellMessage.FailedWriteSession({ sessionID, target, failure, message, toast })
          })
        )
    })
  )
}

/** Keeps the docked section this browser left open (a refused storage keeps it for the page). */
export class SaveOpenSection extends Command.Service<SaveOpenSection>()('agents/SaveOpenSection', {
  args: { section: Schema.NullOr(AgentsSectionSchema) }
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore

      return ({ section }) =>
        (section === null ? store.remove(openSectionKey) : store.set(openSectionKey, section)).pipe(
          Effect.ignore
        )
    })
  )
}

/** Keeps the host graph's range this browser picked (a refused storage keeps it for the page). */
export class SaveHostRange extends Command.Service<SaveHostRange>()('host/SaveHostRange', {
  args: { range: HostRange }
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore

      return ({ range }) => store.set(hostRangeKey, range).pipe(Effect.ignore)
    })
  )
}

/** `u` / `d`: the chat's conversation half a page up (`-1`) or down (`1`). */
export class ScrollChat extends Command.Service<ScrollChat>()('sessions/ScrollChat', {
  args: { direction: Schema.Literals([1, -1]) }
}) {
  static readonly layer = this.toLayer(
    inChat(({ direction }: { readonly direction: 1 | -1 }) => (direction === 1 ? 'd' : 'u'))
  )
}

/** `G`: the chat's conversation to the latest message, following a reply again. */
export class ScrollChatToEnd extends Command.Service<ScrollChatToEnd>()(
  'sessions/ScrollChatToEnd',
  {}
) {
  static readonly layer = this.toLayer(inChat(() => 'G'))
}

/** `i`: the caret in the chat's composer (ending a keyboard's focus hold). */
export class FocusComposer extends Command.Service<FocusComposer>()('sessions/FocusComposer', {}) {
  static readonly layer = this.toLayer(inChat(() => 'i'))
}

/**
 * Asks the server which client build it serves (each time the live stream connects, as a deploy
 * restarts the server). Unreachable: the next connect asks again.
 */
export class CheckVersion extends Command.Service<CheckVersion>()('page/CheckVersion', {
  success: ShellMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vltra = yield* Vltra

      return () =>
        vltra.version.pipe(
          Effect.match({
            onSuccess: build => ShellMessage.CheckedVersion({ build }),
            onFailure: () => ShellMessage.CheckedVersion({ build: null })
          })
        )
    })
  )
}

/**
 * A deploy replaced the page's build: whether the user might be typing now (`Page.busy`), which a
 * reload would lose.
 */
export class CheckPageBusy extends Command.Service<CheckPageBusy>()('page/CheckPageBusy', {
  success: ShellMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const page = yield* Page

      return () => Effect.map(page.busy, busy => ShellMessage.CheckedPageBusy({ busy }))
    })
  )
}

/** Copies a session's link in Vltra (the chat bar's menu), then says whether it did. */
export class CopyLink extends Command.Service<CopyLink>()('page/CopyLink', {
  args: { path: Schema.String },
  success: ShellMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const page = yield* Page

      return ({ path }) =>
        page.copyLink(path).pipe(
          Effect.match({
            onSuccess: () => ShellMessage.CopiedLink({ copied: true }),
            onFailure: () => ShellMessage.CopiedLink({ copied: false })
          })
        )
    })
  )
}

/** Reloads the page (a deploy's new build). */
export class ReloadPage extends Command.Service<ReloadPage>()('page/ReloadPage', {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const page = yield* Page

      return () => page.reload
    })
  )
}

/** This browser's push subscription told to Vltra again (each app open). */
export class RefreshPush extends Command.Service<RefreshPush>()('push/RefreshPush', {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const push = yield* BrowserPush

      return () => push.refresh
    })
  )
}

/** Drops a failed launch from the list (its ×); a refusal says why. */
export class DismissLaunch extends Command.Service<DismissLaunch>()('launches/DismissLaunch', {
  args: { id: Schema.String },
  success: ShellMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const launches = yield* Launches

      return ({ id }) =>
        launches.dismiss(id).pipe(
          Effect.match({
            onSuccess: () => ShellMessage.SucceededDismissLaunch({ id }),
            onFailure: ({ message }) => ShellMessage.FailedDismissLaunch({ id, message })
          })
        )
    })
  )
}

// --- plans -------------------------------------------------------------------------------------

const push = (route: DashboardRoute) => Router.push(AppRoute, route).pipe(Command.asNoop)

const replace = (route: DashboardRoute) => Router.replace(AppRoute, route).pipe(Command.asNoop)

const back = () => Router.Back.make({}).pipe(Command.asNoop)

type ShellCommand =
  | ReturnType<typeof push>
  | ReturnType<typeof replace>
  | ReturnType<typeof back>
  | ReturnType<typeof ShowToast.make>
  | ReturnType<typeof CloseToast.make>
  | ReturnType<typeof WriteSession.make>
  | ReturnType<typeof SaveOpenSection.make>
  | ReturnType<typeof ScrollChat.make>
  | ReturnType<typeof ScrollChatToEnd.make>
  | ReturnType<typeof FocusComposer.make>
  | ReturnType<typeof ReloadLauncherList.make>

/**
 * What a message does, built up by the helpers below and applied once
 * (`$.set(plan.model).run(...plan.commands)`): the next Model and the Commands to run.
 */
type Plan = {
  readonly model: ShellModel
  readonly commands: ReadonlyArray<ShellCommand>
}

const planOf = (model: ShellModel): Plan => ({ model, commands: [] })

const evolved = (plan: Plan, fields: Partial<ShellModel>): Plan => ({
  ...plan,
  model: { ...plan.model, ...fields }
})

const running = (plan: Plan, command: ShellCommand): Plan => ({
  ...plan,
  commands: [...plan.commands, command]
})

/**
 * Opens `sessionID` (`use-selected-session.ts`): from a tab with none open, a history entry of its
 * own (Back closes it); from another session, in its place.
 */
const select = (plan: Plan, sessionID: string): Plan => {
  const { route } = plan.model

  if (route.search.session === sessionID) return plan

  const to = withSession(route, sessionID)

  return route.search.session === undefined
    ? running(evolved(plan, { cursor: null, pushedOn: screenOf(route) }), push(to))
    : running(evolved(plan, { cursor: null }), replace(to))
}

/** Closes the open session: back when Vltra pushed its entry on this tab, else in place. */
const close = (plan: Plan): Plan => {
  const { route, pushedOn } = plan.model

  if (route.search.session === undefined) return plan

  return pushedOn === screenOf(route)
    ? running(evolved(plan, { pushedOn: null }), back())
    : running(evolved(plan, { pushedOn: null }), replace(withSession(route, undefined)))
}

// --- Done, Undo, Reopen, Snooze, Wake ------------------------------------------------------------

const toastIdOf = (sessionID: string) => `handled:${sessionID}`

/**
 * Shows `change` on the session's row at once (until the server's next word on it), dropping the
 * overrides the server has answered since.
 */
const withOverride = (plan: Plan, state: ShellState, sessionID: string, change: RowChange) => {
  const overrides = new Map(
    Array.from(plan.model.overrides).filter(
      ([id, override]) => state.live?.rows.get(id) === override.base
    )
  )

  const base = state.live?.rows.get(sessionID)

  if (base !== undefined) overrides.set(sessionID, { ...change, base })

  return evolved(plan, { overrides })
}

const writeOf = (change: RowChange) => {
  switch (change.target) {
    case 'handled':
      return SessionWrite.MarkHandled()
    case 'finished':
      return SessionWrite.Reopen()
    case 'snoozed':
      return SessionWrite.Snooze({ until: change.until })
    case 'awake':
      return SessionWrite.Unsnooze()
  }
}

/** A write shown at once as `change`; `toast` names the toast a failure closes. */
const write = (
  plan: Plan,
  state: ShellState,
  sessionID: string,
  change: RowChange,
  failure: string,
  toast: string | null
): Plan =>
  running(
    withOverride(plan, state, sessionID, change),
    WriteSession.make({ sessionID, write: writeOf(change), target: change.target, failure, toast })
  )

/** A write shown at once, with a toast (`title`, the session's title) whose Undo runs `undo`. */
const writeWithUndo = (
  plan: Plan,
  state: ShellState,
  options: {
    readonly sessionID: string
    readonly change: RowChange
    readonly title: string
    readonly undo: Undo
    readonly failure: string
  }
): Plan => {
  const { sessionID } = options
  const toast = toastIdOf(sessionID)
  const undos = new Map(plan.model.undos)

  undos.set(toast, options.undo)

  return running(
    write(evolved(plan, { undos }), state, sessionID, options.change, options.failure, toast),
    ShowToast.make({
      id: toast,
      type: 'message-undo',
      title: options.title,
      description: state.live?.rows.get(sessionID)?.title ?? sessionID,
      timeout: undoWindow
    })
  )
}

const markHandled = (plan: Plan, state: ShellState, sessionID: string) =>
  writeWithUndo(plan, state, {
    sessionID,
    change: { target: 'handled' },
    title: 'Done',
    undo: { sessionID, undo: 'reopen' },
    failure: 'Could not mark done'
  })

const snooze = (plan: Plan, state: ShellState, sessionID: string, until: number) => {
  const now = state.now ?? until
  const row = state.live?.rows.get(sessionID)
  const previous = row !== undefined && isSnoozed(row, now) ? row.snoozedUntil : undefined

  return writeWithUndo(plan, state, {
    sessionID,
    change: { target: 'snoozed', until },
    title: `Snoozed until ${wakeText(until, now)}`,
    undo:
      previous === undefined
        ? { sessionID, undo: 'unsnooze' }
        : { sessionID, undo: 'resnooze', until: previous },
    failure: 'Could not snooze'
  })
}

const runUndo = (plan: Plan, state: ShellState, undo: Undo): Plan => {
  switch (undo.undo) {
    case 'reopen':
      return write(plan, state, undo.sessionID, { target: 'finished' }, 'Could not undo', null)
    case 'unsnooze':
      return write(plan, state, undo.sessionID, { target: 'awake' }, 'Could not undo', null)
    case 'resnooze':
      return undo.until === undefined
        ? plan
        : write(
            plan,
            state,
            undo.sessionID,
            { target: 'snoozed', until: undo.until },
            'Could not undo',
            null
          )
  }
}

/**
 * Done or Snooze on `sessionID` (`act`); when it is the open session (or `always`, the `e` key on a
 * needs-me row), the next needs-me session opens, or none (the empty state) once none is left.
 */
const advance = (
  plan: Plan,
  state: ShellState,
  sessionID: string,
  act: (plan: Plan) => Plan,
  always: boolean
): Plan => {
  const next = state.list === undefined ? undefined : nextNeedsMe(state.list.needsYou, sessionID)
  const isOpen = sessionID === state.selected
  const acted = act(plan)

  if (!isOpen && !always) return acted

  if (next !== undefined) return select(acted, next.row.id)

  return isOpen ? close(acted) : acted
}

// --- the keys' moves -----------------------------------------------------------------------------

/**
 * The keys onto the `to`th entry, as the sidebar shows them: a row opens; a header takes the
 * cursor, `Enter` folds it.
 */
const goTo = (plan: Plan, state: ShellState, to: number): Plan => {
  const entry = state.entries[to]

  if (entry === undefined) return plan

  return entry.kind === 'row'
    ? select(evolved(plan, { cursor: null }), entry.item.row.id)
    : evolved(plan, { cursor: { key: entry.key, index: to, under: state.selected ?? null } })
}

const toggleSection = (plan: Plan, section: AgentsSection): Plan => {
  const openSection = plan.model.openSection === section ? null : section

  return running(evolved(plan, { openSection }), SaveOpenSection.make({ section: openSection }))
}

const tabOf: Readonly<Record<'goAgents' | 'goProjects' | 'goStats' | 'goSettings', VltraScreen>> = {
  goAgents: 'agents',
  goProjects: 'projects',
  goStats: 'stats',
  goSettings: 'settings'
}

/** A tab: a history entry of its own (Back returns), keeping the open session (`nav.show`). */
const showTab = (plan: Plan, screen: VltraScreen): Plan =>
  screenOf(plan.model.route) === screen
    ? plan
    : running(plan, push(dashboardTo(plan.model.route, screen)))

/**
 * `1`–`9` from another tab: the Nth session that needs me (unfiltered, as the count line counts),
 * opened in Agents with no filter (the Next app's `openSession`).
 */
const openNeedsYou = (plan: Plan, state: ShellState, index: number): Plan => {
  const item =
    state.view === undefined || state.now === undefined
      ? undefined
      : needsYouList(state.view, state.now)[index]

  if (item === undefined) return plan

  // `openSession`: Agents as it opens, with no filter.
  return running(
    evolved(plan, { cursor: null }),
    push(AppRoute.Dashboard({ search: { session: item.row.id } }))
  )
}

const pressedKey = (plan: Plan, state: ShellState, key: Exclude<ShellKey, 'new'>): Plan => {
  switch (key) {
    case 'help':
      return evolved(plan, { helpOpen: true })
    case 'insert':
      return running(plan, FocusComposer.make({}))
    case 'scrollUp':
      return running(plan, ScrollChat.make({ direction: -1 }))
    case 'scrollDown':
      return running(plan, ScrollChat.make({ direction: 1 }))
    case 'scrollEnd':
      return running(plan, ScrollChatToEnd.make({}))
    case 'goAgents':
    case 'goProjects':
    case 'goStats':
    case 'goSettings':
      return showTab(plan, tabOf[key])
    case 'down':
    case 'up':
      return goTo(
        plan,
        state,
        steppedIndex(state.entries, state.cursorIndex, state.selected, key === 'down' ? 1 : -1)
      )
    case 'enter': {
      const focused = state.focused

      if (focused === undefined) return plan

      return focused.kind === 'row'
        ? select(plan, focused.item.row.id)
        : toggleSection(plan, focused.section)
    }

    case 'done': {
      const target = doneTarget(state)

      if (target === undefined) return plan

      // Beside Projects' page, `e` marks the open session done and keeps it open.
      if (!onAgents(plan.model)) return markHandled(plan, state, target.id)

      const needsYou = state.list?.needsYou.some(item => item.row.id === target.id) ?? false

      return advance(
        plan,
        state,
        target.id,
        acted => markHandled(acted, state, target.id),
        needsYou
      )
    }

    case 'snooze': {
      const target = snoozeTarget(state)

      return target === undefined ? plan : evolved(plan, { snoozing: target.id })
    }

    case 'filter':
      return evolved(plan, { filterOpen: true })
    case 'shorterRange':
    case 'longerRange': {
      const { route } = plan.model
      const preset = steppedPreset(periodOf(route), key === 'shorterRange' ? -1 : 1)

      return running(plan, replace(withPeriod(route, StatsPeriod.Preset({ preset }))))
    }

    case 'escape':
      return close(plan)
  }
}

/** A plan as an update slice: its Model, then its Commands (`applied(plan)($, message)`). */
/** Opens the launcher on `request`, reading its list again. */
const openLauncher = (plan: Plan, request: LauncherRequest): Plan =>
  running(
    evolved(plan, { launcher: request, launcherOpens: plan.model.launcherOpens + 1 }),
    ReloadLauncherList.make({})
  )

const applied = (plan: Plan) => ShellDef.update($ => $.set(plan.model).run(...plan.commands))

// --- the component -------------------------------------------------------------------------------

/** The tab that shows: Agents, Settings, or the placeholder of a tab still to come. */
const TabBody = ShellDef.fragment(
  (h, model: ShellModel, state: ShellState, meters: PhoneMeters) => {
    const screen = screenOf(model.route)

    switch (screen) {
      case 'agents':
        return AgentsTab(h, model, state, meters)
      case 'settings':
        if (state.now === undefined) return null

        return [
          SettingsPageLazy(h, {
            key: 'settings',
            props: {
              now: state.now,
              oldBranches:
                state.launcherList === undefined
                  ? null
                  : branchCount(branchGroups(state.launcherList))
            },
            onEmit: {
              RequestedBranchCleanup: () => ShellMessage.ClickedCleanUpOldBranches(),
              Toasted: toast => ShellMessage.RequestedToast(toast),
              ChangedRecording: ({ recording }) => ShellMessage.ChangedRecordingKey({ recording })
            },
            fallback: () => h.span.attr('hidden', '')
          }),
          BranchCleanupDialog(h, model, state.now)
        ]
      case 'projects':
        return ProjectsTab(h, model, state)
      case 'stats':
        return StatsTab(h, model, state)
    }
  }
)

const ShellView = ShellDef.view((h, model) => {
  const state = shellState(model, h.queries)
  const live = h.queries.live

  const counts =
    state.view === undefined || state.now === undefined
      ? undefined
      : countRows(Array.from(state.view.rows.values()), state.now)

  // Hidden until loaded; a failed read keeps the last (`AsyncResult.value`).
  const usage = Option.getOrUndefined(AsyncResult.value(h.queries.usage))
  const host = Option.getOrUndefined(AsyncResult.value(h.queries.host))
  const merges = mergesRead(h.queries.merges)
  const now = state.now

  const link = AsyncResult.isSuccess(live)
    ? linkStatus(live.waiting ? 'reconnecting' : 'live', live.value.connection)
    : linkStatus('reconnecting', { status: 'connecting', since: 0, failures: 0 })

  // A finished run's latest answer, for the phone's cards, once read.
  const answer = (sessionID: string, idle: number | undefined) =>
    idle === undefined
      ? undefined
      : Option.getOrUndefined(
          Option.flatMap(h.queries.summaries.get({ sessionID, idle }), entry =>
            AsyncResult.isSuccess(entry.result) ? Option.some(entry.result.value) : Option.none()
          )
        )

  const meters: PhoneMeters = { pools: usage?.pools ?? [], host, merges, answer }

  return (
    h.div
      .class('flex min-h-dvh flex-col font-mono text-sm lg:h-dvh')
      // A finger's swipe on a row: left, Done; right, the snooze picker.
      .onMount(
        TrackSwipes({}).pipe(
          Mount.map(({ row, side }) =>
            side === 'left'
              ? ShellMessage.ClickedDone({ sessionID: row })
              : ShellMessage.ClickedSnooze({ sessionID: row })
          )
        )
      )
      .children(
        // The phone has no header: a slim line on top once a reconnect lasts, the tabs at the foot.
        model.phone
          ? HeaderConnection(h, {
              key: link.healthy ? 'live' : 'down',
              props: { link, line: true }
            })
          : VltraHeader(h, {
              route: model.route,
              counts: counts ?? noCounts,
              link,
              merges:
                merges === undefined || now === undefined
                  ? undefined
                  : MergesIndicator(h, { key: 'merges', props: { read: merges, now } }),
              usage:
                usage === undefined || now === undefined || usage.pools.length === 0
                  ? undefined
                  : UsageLine(h, { key: 'usage', props: { usage, now } }),
              host:
                host === undefined || now === undefined
                  ? undefined
                  : HostLoad(h, {
                      key: 'host',
                      props: {
                        host,
                        read: hostUsageRead(h.queries.hostUsage),
                        now,
                        range: model.hostRange,
                        open: model.hostPanelOpen
                      },
                      onEmit: {
                        RequestedOpen: () => ShellMessage.RequestedOpenHostPanel(),
                        RequestedClose: () => ShellMessage.RequestedCloseHostPanel(),
                        PickedRange: ({ range }) => ShellMessage.PickedHostRange({ range }),
                        RequestedSession: ({ sessionID }) =>
                          ShellMessage.RequestedHostSession({ sessionID })
                      }
                    })
            }),
        h.main
          .class(
            cn(
              'flex min-h-0 flex-1 flex-col',
              model.phone && 'pb-[calc(3.5rem+env(safe-area-inset-bottom))]'
            )
          )
          .children(TabBody(h, model, state, meters)),
        model.phone &&
          BottomTabs(h, {
            route: model.route,
            needYou: needYouCount(counts ?? noCounts),
            onNew: ShellMessage.ClickedNewSession()
          }),
        model.phone &&
          now !== undefined &&
          UsageSheet(h, {
            open: model.meterSheet === 'usage',
            pools: meters.pools,
            now,
            closed: ShellMessage.RequestedCloseMeterSheet()
          }),
        model.phone &&
          merges !== undefined &&
          now !== undefined &&
          MergesSheet(h, {
            open: model.meterSheet === 'merges',
            read: merges,
            now,
            closed: ShellMessage.RequestedCloseMeterSheet()
          }),
        model.phone &&
          host !== undefined &&
          now !== undefined &&
          HostSheet(h, {
            key: 'host-sheet',
            props: {
              open: model.meterSheet === 'host',
              host,
              read: hostUsageRead(h.queries.hostUsage),
              now,
              range: model.hostRange
            },
            onEmit: {
              RequestedClose: () => ShellMessage.RequestedCloseMeterSheet(),
              PickedRange: ({ range }) => ShellMessage.PickedHostRange({ range }),
              RequestedSession: ({ sessionID }) => ShellMessage.RequestedHostSession({ sessionID })
            }
          }),
        model.launcher !== null &&
          now !== undefined &&
          LauncherDialogLazy(h, {
            key: `launcher-${model.launcherOpens}`,
            props: {
              list: state.launcherList ?? null,
              request: model.launcher,
              now,
              phone: model.phone
            },
            onEmit: {
              RequestedClose: () => ShellMessage.RequestedCloseLauncher(),
              StartedSession: ({ sessionID, place }) =>
                ShellMessage.StartedLauncherSession({ sessionID, place }),
              FailedSession: ({ message }) => ShellMessage.FailedLauncherSession({ message }),
              Launched: ({ launchID, branch }) =>
                ShellMessage.LaunchedWorktree({ launchID, branch })
            },
            fallback: () => h.span.attr('hidden', '')
          }),
        model.helpOpen &&
          ShortcutsDialogLazy(h, {
            props: {
              screen: screenOf(model.route),
              keymap: state.keymap,
              installed: model.appWindow.standalone || model.appWindow.overlay,
              mac: h.props.mac
            },
            onEmit: { RequestedClose: () => ShellMessage.RequestedCloseShortcutsDialog() },
            fallback: () => h.span.attr('hidden', '')
          })
      )
  )
})

const noCounts = countRows([], 0)

/** The toast that says a deploy replaced the page's build, with Reload. */
const updateToast = 'vltra-updated'

/**
 * The dashboard around the tab showing (DESIGN.md "Clients" → Web): the header (tabs, counts,
 * connection) and the tab, with what every tab shares: the live vltra and its optimistic
 * overrides (Done, Undo, Reopen, Snooze, Wake, each with its toast), the clock, the open session
 * (`?session=`) and, on Agents, its keys. Under the root's `Toasts`, so it posts to them.
 */
export const ShellNoDeps = ShellDef.make({
  // Every app open tells Vltra this browser's push subscription again (`RefreshPush`).
  init: $ =>
    $.set({
      route: $.props.route,
      now: null,
      launchesNow: null,
      overrides: new Map(),
      undos: new Map(),
      pushedOn: null,
      cursor: null,
      openSection: $.props.openSection,
      filterOpen: false,
      snoozing: null,
      listedOpen: null,
      createdSession: null,
      toasts: 0,
      leaderAt: null,
      helpOpen: false,
      appWindow: { standalone: false, overlay: false },
      linked: false,
      updateWaiting: false,
      dismissing: new Set(),
      controlFocused: false,
      hostPanelOpen: false,
      hostPanelOpens: 0,
      hostRange: $.props.hostRange,
      phone: $.props.phone,
      meterSheet: null,
      launcher: null,
      launcherOpens: 0,
      awaitedLaunch: null,
      recordingKey: false,
      statsSample: null,
      ...projectsInit
    }).run(RefreshPush.make({}), MoveLegacyWakeTime.make({})),
  update: {
    ...projectsUpdate,
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        createdSession: id => (id === route.search.session ? id : null),
        // Stats draws the live vltra as it was when its range or filter last changed.
        statsSample: sample =>
          screenOf(route) !== 'stats'
            ? null
            : sample !== null &&
                screenOf($.model.route) === 'stats' &&
                Equal.equals(periodOf(route), periodOf($.model.route)) &&
                projectOf(route) === projectOf($.model.route)
              ? sample
              : statsSampleOf(shellState($.model, $.queries)),
        // Opening something else, or another tab, gives up waiting for a launch.
        awaitedLaunch: awaited =>
          awaited !== null &&
          (awaited.selected !== (route.search.session ?? null) ||
            awaited.screen !== screenOf(route))
            ? null
            : awaited,
        // A tab switch ends the entry Vltra pushed for the session (Back no longer closes it).
        pushedOn: pushed =>
          pushed === screenOf(route) && route.search.session !== undefined ? pushed : null,
        cursor: null,
        // Leaving Settings ends a recording (its recorder goes with it).
        recordingKey: recording => recording && screenOf(route) === 'settings',
        // Another project's page (or none) closes the one's confirmation; the list ends a push.
        projectDialog: dialog =>
          dialog !== null &&
          (dialog.kind === 'allBranches'
            ? screenOf(route) === 'settings'
            : screenOf(route) === 'projects' &&
              (route.search.project ?? dialog.project) === dialog.project)
            ? dialog
            : null,
        projectPushed: pushed => pushed && route.search.project !== undefined
      }),
    ChangedLive: $ => {
      const live = $.queries.live
      const selected = $.model.route.search.session
      const linked = AsyncResult.isSuccess(live) && !live.waiting

      const listed =
        selected !== undefined && AsyncResult.isSuccess(live) && live.value.rows.has(selected)

      const followed = followLaunch(
        $.model.awaitedLaunch,
        AsyncResult.isSuccess(live) ? live.value.launches : [],
        { selected: selected ?? null, screen: screenOf($.model.route) }
      )

      const evolvedLive = $.evolve({
        linked,
        statsSample: sample =>
          sample === null && screenOf($.model.route) === 'stats'
            ? statsSampleOf(shellState($.model, $.queries))
            : sample,
        listedOpen: current => (listed && current !== selected ? selected : current),
        createdSession: current => {
          const id = followed.open ?? current

          return id !== null && AsyncResult.isSuccess(live) && live.value.rows.has(id) ? null : id
        },
        awaitedLaunch: followed.awaited,
        cursor: current => (followed.open === undefined ? current : null)
      })

      // The awaited launch is ready where the user still is: its session opens.
      const step =
        followed.open === undefined
          ? evolvedLive
          : evolvedLive.run(
              push(AppRoute.Dashboard({ search: { session: followed.open } })),
              ReloadLauncherList.make({})
            )

      // Each (re)connect: a deploy restarts the server, so ask which build it serves now.
      return linked && !$.model.linked && $.props.build !== null
        ? step.run(CheckVersion.make({}))
        : step
    },
    TickedClock: ($, { now }) =>
      $.evolve({
        now,
        statsSample: sample =>
          sample === null && screenOf($.model.route) === 'stats'
            ? statsSampleOf(shellState({ ...$.model, now }, $.queries))
            : sample
      }),
    PickedStatsPeriod: ($, { period }) =>
      $.set($.model).run(replace(withPeriod($.model.route, period))),
    // A Stats read answered: its charts take the live vltra and clock as they are now.
    AnsweredStatsRead: $ =>
      $.evolve({ statsSample: statsSampleOf(shellState($.model, $.queries)) }),
    TickedLaunchClock: ($, { now }) => $.evolve({ launchesNow: now }),
    ClickedSession: ($, message) => applied(select(planOf($.model), message.sessionID))($, message),
    ClickedDone: ($, message) => {
      const state = shellState($.model, $.queries)
      const { sessionID } = message

      return applied(
        advance(
          planOf($.model),
          state,
          sessionID,
          plan => markHandled(plan, state, sessionID),
          false
        )
      )($, message)
    },
    ClickedSnooze: ($, { sessionID }) => $.evolve({ snoozing: sessionID }),
    ClickedReopen: ($, message) =>
      applied(
        write(
          planOf($.model),
          shellState($.model, $.queries),
          message.sessionID,
          { target: 'finished' },
          'Could not reopen',
          null
        )
      )($, message),
    ClickedWake: ($, message) =>
      applied(
        write(
          planOf($.model),
          shellState($.model, $.queries),
          message.sessionID,
          { target: 'awake' },
          'Could not bring it back',
          null
        )
      )($, message),
    ClickedSection: ($, message) =>
      applied(toggleSection(planOf($.model), message.section))($, message),
    ClickedNewSession: ($, message) =>
      applied(openLauncher(planOf($.model), LauncherRequest.Pick()))($, message),
    RequestedLauncher: ($, message) =>
      applied(openLauncher(planOf($.model), message.request))($, message),
    RequestedCloseLauncher: $ => $.evolve({ launcher: null }),
    StartedLauncherSession: ($, message) =>
      applied(
        running(
          running(
            running(
              evolved(planOf($.model), {
                launcher: null,
                cursor: null,
                awaitedLaunch: null,
                createdSession: message.sessionID,
                toasts: $.model.toasts + 1,
                projectStarting: false
              }),
              push(AppRoute.Dashboard({ search: { session: message.sessionID } }))
            ),
            ShowToast.make({
              id: `launcher:${$.model.toasts + 1}`,
              type: 'message',
              title: `New session in ${message.place}`
            })
          ),
          ReloadLauncherList.make({})
        )
      )($, message),
    FailedLauncherSession: ($, { message }) =>
      $.evolve({ toasts: toasts => toasts + 1, projectStarting: false }).run(
        ShowToast.make({
          id: `error:${$.model.toasts + 1}`,
          type: 'error',
          title: `Could not start a session: ${message}`
        })
      ),
    LaunchedWorktree: ($, { launchID, branch }) =>
      $.evolve({
        launcher: null,
        toasts: toasts => toasts + 1,
        awaitedLaunch: () => ({
          id: launchID,
          seen: false,
          selected: $.model.route.search.session ?? null,
          screen: screenOf($.model.route)
        })
      }).run(
        ShowToast.make({
          id: `launcher:${$.model.toasts + 1}`,
          type: 'message',
          title: `Provisioning ${branch}…`
        }),
        ReloadLauncherList.make({})
      ),
    PickedProjectFilter: ($, { project }) =>
      $.evolve({ filterOpen: false }).run(
        replace(withProject($.model.route, project ?? undefined))
      ),
    RequestedOpenProjectFilter: $ => $.evolve({ filterOpen: true }),
    RequestedCloseProjectFilter: $ => $.evolve({ filterOpen: false }),
    PressedKey: ($, message) => {
      const { key } = message

      if (key === 'new') {
        return applied(
          openLauncher(evolved(planOf($.model), { leaderAt: null }), LauncherRequest.Pick())
        )($, message)
      }

      const plan = evolved(planOf($.model), { leaderAt: null })

      if (
        screenOf($.model.route) === 'projects' &&
        (key === 'down' || key === 'up' || key === 'filter' || key === 'enter')
      ) {
        const command = projectsKey($.model, $.queries, key)

        return command === undefined ? $.set(plan.model) : $.set(plan.model).run(command)
      }

      return applied(pressedKey(plan, shellState($.model, $.queries), key))($, message)
    },
    PressedSessionKey: ($, message) => {
      const plan = evolved(planOf($.model), { leaderAt: null })
      const state = shellState($.model, $.queries)

      return applied(
        onAgents($.model)
          ? goTo(plan, state, message.index)
          : openNeedsYou(plan, state, message.index)
      )($, message)
    },
    PressedLeader: ($, { at }) => $.evolve({ leaderAt: at }),
    EndedLeader: $ => $.evolve({ leaderAt: null }),
    RequestedCloseShortcutsDialog: $ => $.evolve({ helpOpen: false }),
    ChangedAppWindow: ($, { mode, matches }) =>
      $.evolve({
        appWindow: current =>
          mode === 'standalone'
            ? { ...current, standalone: matches }
            : { ...current, overlay: matches }
      }),
    // Unreachable (`null`): the next connect asks again.
    CheckedVersion: ($, { build }) =>
      build === null || $.props.build === null || build === $.props.build || $.model.updateWaiting
        ? $.model
        : $.set($.model).run(CheckPageBusy.make({})),
    // Hidden or idle: at once. Typing: a toast with Reload, and a reload when the page hides.
    CheckedPageBusy: ($, { busy }) =>
      busy
        ? $.evolve({ updateWaiting: true }).run(
            ShowToast.make({
              id: updateToast,
              type: 'message-reload',
              title: 'Vltra was updated',
              timeout: 0
            })
          )
        : $.set($.model).run(ReloadPage.make({})),
    HidPage: $ => $.set($.model).run(ReloadPage.make({})),
    OpenedNotification: ($, message) => {
      const route = Option.flatMap(AppRoute.parse(message.url), parsed =>
        Predicate.isTagged(parsed, 'Dashboard') ? Option.some(parsed) : Option.none()
      )

      return Option.match(route, {
        onNone: () => $.model,
        onSome: target =>
          applied(running(evolved(planOf($.model), { cursor: null }), push(target)))($, message)
      })
    },
    ChangedStoredSection: ($, { section }) => $.evolve({ openSection: section }),
    MovedFocus: ($, { onControl }) => $.evolve({ controlFocused: onControl }),
    RequestedOpenHostPanel: $ =>
      $.evolve({ hostPanelOpen: true, hostPanelOpens: opens => opens + 1 }),
    RequestedCloseHostPanel: $ => $.evolve({ hostPanelOpen: false }),
    ChangedLayout: ($, { phone }) => $.evolve({ phone }),
    // The host's sheet reads who uses the host as the header's panel does.
    ClickedMeters: ($, { sheet }) =>
      sheet === 'host'
        ? $.evolve({ meterSheet: sheet, hostPanelOpen: true, hostPanelOpens: opens => opens + 1 })
        : $.evolve({ meterSheet: sheet }),
    RequestedCloseMeterSheet: $ => $.evolve({ meterSheet: null, hostPanelOpen: false }),
    RequestedCopyLink: ($, { sessionID }) =>
      $.set($.model).run(
        CopyLink.make({ path: AppRoute.print(withSession($.model.route, sessionID)) })
      ),
    CopiedLink: ($, { copied }) =>
      $.evolve({ toasts: toasts => toasts + 1 }).run(
        ShowToast.make(
          copied
            ? { id: `copied:${$.model.toasts + 1}`, type: 'message', title: 'Link copied' }
            : {
                id: `error:${$.model.toasts + 1}`,
                type: 'error',
                title: 'Could not copy the link'
              }
        )
      ),
    PickedHostRange: ($, { range }) =>
      $.evolve({ hostRange: range }).run(SaveHostRange.make({ range })),
    ChangedStoredHostRange: ($, { range }) => $.evolve({ hostRange: range }),
    // A session in the host panel: Agents with it open, pushed (the Next app's `openSession`).
    RequestedHostSession: ($, message) =>
      applied(
        running(
          evolved(planOf($.model), { cursor: null, hostPanelOpen: false, meterSheet: null }),
          push(AppRoute.Dashboard({ search: { session: message.sessionID } }))
        )
      )($, message),
    ClickedDismissLaunch: ($, { id }) =>
      $.evolve({ dismissing: current => new Set([...current, id]) }).run(
        DismissLaunch.make({ id })
      ),
    SucceededDismissLaunch: ($, { id }) =>
      $.evolve({ dismissing: current => new Set([...current].filter(other => other !== id)) }),
    FailedDismissLaunch: ($, message) =>
      applied(
        running(
          evolved(planOf($.model), {
            dismissing: new Set([...$.model.dismissing].filter(other => other !== message.id)),
            toasts: $.model.toasts + 1
          }),
          ShowToast.make({
            id: `error:${$.model.toasts + 1}`,
            type: 'error',
            title: `Could not dismiss: ${message.message}`
          })
        )
      )($, message),
    ChoseSnoozeDialog: ($, message) => {
      const sessionID = $.model.snoozing

      if (sessionID === null) return $.model

      const plan = evolved(planOf($.model), { snoozing: null })
      const state = shellState(plan.model, $.queries)

      return applied(
        advance(
          plan,
          state,
          sessionID,
          next => snooze(next, state, sessionID, message.until),
          false
        )
      )($, message)
    },
    RequestedCloseSnoozeDialog: $ => $.evolve({ snoozing: null }),
    RequestedCloseSessionPanel: ($, message) => applied(close(planOf($.model)))($, message),
    FollowedSessionPanel: ($, { sessionID }) =>
      $.model.route.search.session === sessionID
        ? $.model
        : $.set($.model).run(replace(withSession($.model.route, sessionID))),
    SucceededWriteSession: $ => $.model,
    FailedWriteSession: ($, message) => {
      const { sessionID, target, failure, toast } = message
      const overrides = new Map($.model.overrides)

      if (overrides.get(sessionID)?.target === target) overrides.delete(sessionID)

      const id = `error:${$.model.toasts + 1}`

      const plan = running(
        evolved(planOf($.model), { overrides, toasts: $.model.toasts + 1 }),
        ShowToast.make({ id, type: 'error', title: `${failure}: ${message.message}` })
      )

      return applied(toast === null ? plan : running(plan, CloseToast.make({ id: toast })))(
        $,
        message
      )
    },
    PressedToastAction: ($, message) => {
      if (message.id === updateToast) return $.set($.model).run(ReloadPage.make({}))

      const undo = $.model.undos.get(message.id)

      if (undo === undefined) return $.model

      const undos = new Map($.model.undos)

      undos.delete(message.id)

      const plan = evolved(planOf($.model), { undos })

      return applied(runUndo(plan, shellState(plan.model, $.queries), undo))($, message)
    },
    RequestedToast: ($, toast) =>
      $.evolve({ toasts: toasts => toasts + 1 }).run(
        ShowToast.make({
          id: `${toast.type === 'error' ? 'error' : 'settings'}:${$.model.toasts + 1}`,
          ...toast
        })
      ),
    ChangedRecordingKey: ($, { recording }) => $.evolve({ recordingKey: recording }),
    LeftOpenSession: ($, message) => {
      const plan = evolved(planOf($.model), { listedOpen: null })

      return applied($.model.route.search.session === message.sessionID ? close(plan) : plan)(
        $,
        message
      )
    }
  },
  subscriptions: $ => {
    const state = shellState($.model, $.queries)
    const selected = state.selected

    const settingUp = state.view?.launches.some(
      launch => launch.status !== 'failed' && launch.status !== 'ready'
    )

    const keymap = state.keymap

    const keys: KeyContext = {
      keymap,
      state,
      screen: screenOf($.model.route),
      installed: $.model.appWindow.standalone || $.model.appWindow.overlay,
      mac: $.props.mac,
      leaderAt: $.model.leaderAt,
      controlFocused: $.model.controlFocused,
      phone: $.model.phone
    }

    return [
      state.live !== undefined &&
        (selected !== undefined || screenOf($.model.route) === 'agents') &&
        Subscription.make('warm-rune', warmRune),
      Router.subscription(AppRoute.subset(['Dashboard']), $.model.route, route =>
        ShellMessage.ChangedRoute({ route })
      ),
      Subscription.make(
        'clock',
        clockTicks(clockTick).pipe(Stream.map(now => ShellMessage.TickedClock({ now })))
      ),
      settingUp === true &&
        Subscription.make(
          'launch-clock',
          clockTicks('1 second').pipe(Stream.map(now => ShellMessage.TickedLaunchClock({ now })))
        ),
      Subscription.make(
        'toast-actions',
        Stream.unwrap(
          Effect.gen(function* () {
            const actions = yield* ToastActions

            return actions.pressed.pipe(Stream.map(id => ShellMessage.PressedToastAction({ id })))
          })
        )
      ),
      // The open session left Vltra's list (archived with no other tab, deleted): its panel closes
      // after `goneGrace`. One never listed (a deep link) keeps the panel and its note.
      selected !== undefined &&
        $.model.listedOpen === selected &&
        state.live !== undefined &&
        !state.live.rows.has(selected) &&
        Subscription.make('gone', selected, sessionID =>
          Stream.fromEffect(
            Effect.as(Effect.sleep(goneGrace), ShellMessage.LeftOpenSession({ sessionID }))
          )
        ),
      // The leader and what it hands Vltra, ahead of every element (`ShellKeys.ts`); none while
      // Settings records a shortcut.
      !$.model.recordingKey &&
        HtmlSubscription.onDocument('keydown', press => capturedKeyMessage(keys, press), {
          capture: true,
          preventDefault: true
        }),
      // The keys as pressed; the filter's search keeps its own while open.
      !$.model.filterOpen &&
        !$.model.recordingKey &&
        HtmlSubscription.onDocument('keydown', press => pressedKeyMessage(keys, press), {
          preventDefault: true
        }),
      HtmlSubscription.onMediaQuery(phoneQuery, matches =>
        ShellMessage.ChangedLayout({ phone: matches })
      ),
      HtmlSubscription.onMediaQuery(appWindowQueries[0], matches =>
        ShellMessage.ChangedAppWindow({ mode: 'standalone', matches })
      ),
      HtmlSubscription.onMediaQuery(appWindowQueries[1], matches =>
        ShellMessage.ChangedAppWindow({ mode: 'overlay', matches })
      ),
      // A deploy waits for the page to hide, then reloads.
      $.model.updateWaiting &&
        HtmlSubscription.onVisibility(visible => (visible ? undefined : ShellMessage.HidPage())),
      Subscription.make(
        'notification-opens',
        Stream.unwrap(
          Effect.gen(function* () {
            const push = yield* BrowserPush

            return push.opened.pipe(Stream.map(url => ShellMessage.OpenedNotification({ url })))
          })
        )
      ),
      // Where the keyboard's focus is: Enter on a link or a button is that control's.
      Subscription.make(
        'control-focus',
        Stream.unwrap(
          Effect.gen(function* () {
            const page = yield* Page

            return page.controlFocus.pipe(
              Stream.changes,
              Stream.map(onControl => ShellMessage.MovedFocus({ onControl }))
            )
          })
        )
      ),
      // Another tab of this browser picked the host graph's range.
      Subscription.make(
        'stored-host-range',
        Stream.unwrap(
          Effect.gen(function* () {
            const page = yield* Page

            return page
              .storageChanges(hostRangeKey)
              .pipe(
                Stream.map(value =>
                  ShellMessage.ChangedStoredHostRange({ range: storedHostRange(value) })
                )
              )
          })
        )
      ),
      // Another tab of this browser opened or folded a docked section.
      Subscription.make(
        'stored-section',
        Stream.unwrap(
          Effect.gen(function* () {
            const page = yield* Page

            return page
              .storageChanges(openSectionKey)
              .pipe(
                Stream.map(value =>
                  ShellMessage.ChangedStoredSection({ section: sectionOf(value ?? undefined) })
                )
              )
          })
        )
      )
    ]
  },
  view: ShellView
})

/**
 * The shell's Commands and queries over `services` (the browser's, or memory in tests), which it
 * also hands down (the session panel writes through `Sessions`).
 */
export const shellLayer = <E, R>(
  services: Layer.Layer<
    Sessions | Vltra | Launches | BrowserPush | Page | UserSettings | Projects | StatsReads,
    E,
    R
  >
) =>
  Layer.mergeAll(
    WriteSession.layer,
    CheckPairing.layer,
    PairChat.layer,
    SaveOpenSection.layer,
    SaveHostRange.layer,
    ShowToast.layer,
    CloseToast.layer,
    FollowVltra.layer,
    GetSettings.layer,
    GetLauncherList.layer,
    GetUsage.layer,
    GetHost.layer,
    GetMerges.layer,
    GetHostUsage.layer,
    GetRunSummary.layer,
    CopyLink.layer,
    ScrollChat.layer,
    ScrollChatToEnd.layer,
    FocusComposer.layer,
    ToggleTerminal.layer,
    CheckVersion.layer,
    ReloadLauncherList.layer,
    StartSession.layer,
    LaunchWorktree.layer,
    CheckPageBusy.layer,
    ReloadPage.layer,
    RefreshPush.layer,
    DismissLaunch.layer,
    GetNotifications.layer,
    LoadPush.layer,
    TurnPushOn.layer,
    TurnPushOff.layer,
    SendTestPush.layer,
    RemovePushDevice.layer,
    SaveSettings.layer,
    MoveLegacyWakeTime.layer,
    StartProjectSession.layer,
    RetireProjectWorktree.layer,
    CleanUpProject.layer,
    CleanUpOldBranches.layer,
    DeleteLocalBranches.layer,
    DeleteProjectSessions.layer
  ).pipe(Layer.provideMerge(Layer.merge(services, OpenChat.layer)))

/** Over `/api/rpc`, the Vltra API and the window (`main.ts` provides the platform under them). */
export const ShellLayer = shellLayer(
  Layer.mergeAll(
    Sessions.layerRpc,
    Launches.layerRpc,
    BrowserPush.layerBrowser,
    Page.layerBrowser,
    UserSettings.layerRpc,
    Projects.layerRpc,
    StatsReads.layerBrowser
  ).pipe(Layer.provideMerge(Vltra.layerBrowser))
)

/**
 * The queries marked `persist` (the launcher's list) restored from this browser's storage, so a
 * page just opened shows the last answer while it reads again.
 */
const ShellPersistence = QueryPersistence.layerKvs({ prefix: 'vltra', maxAge: '7 days' })

export const Shell = ShellNoDeps.pipe(Component.provide(Layer.merge(ShellLayer, ShellPersistence)))
