import { agentsSections } from '#domain/Board'
import type { AgentsSection, RowChange } from '#domain/Board'
import { steppedIndex } from '#domain/AgentsCursor'
import { actionForKey, sessionDigit } from '#domain/Keymap'
import type { Keymap } from '#domain/Keymap'
import { linkStatus } from '#domain/LinkStatus'
import { nextNeedsMe } from '#domain/Board'
import { canMarkDone, countRows, isSnoozed } from '#domain/SessionState'
import { wakeText } from '#domain/SnoozeTime'
import { Clock, Duration, Effect, Layer, Schema, Stream } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { AsyncResult } from 'effect/reactivity'
import { Command, Component, Router, Subscription } from 'effect/ui'
import { HtmlSubscription } from 'effect/ui/html'
import type { Html } from 'effect/ui/html'
import { Toaster } from 'effect/ui/kit'
import { AgentsTab } from '../agents/AgentsTab.ts'
import { VltraHeader } from '../components/VltraHeader.ts'
import { ToastTypeSchema } from '../kit/Toast.ts'
import { ToastActions } from '../kit/ToastAction.ts'
import { FollowVltra } from '../queries/FollowVltra.ts'
import { GetLauncherList } from '../queries/GetLauncherList.ts'
import { GetSettings } from '../queries/GetSettings.ts'
import { AppRoute, screenOf, withProject, withSession } from '../routes.ts'
import type { DashboardRoute } from '../routes.ts'
import { Sessions } from '../sessions/services/Sessions.ts'
import { Vltra } from '../vltra/services/Vltra.ts'
import { ShellDef } from './ShellDef.ts'
import { AgentsSectionSchema, SessionWrite, ShellEvents, ShellMessage } from './ShellModel.ts'
import type { AgentsKey, ShellModel, Undo } from './ShellModel.ts'
import { onAgents, shellState } from './ShellState.ts'
import type { ShellState } from './ShellState.ts'

/** How often the clock is read again (ages, stuck rows, snoozes waking). */
export const clockTick = Duration.seconds(30)

/** How long the Done and Snoozed toasts (and their Undo) stay up. */
export const undoWindow = 6000

/** How long a session that left Vltra's list keeps its panel (an archive in the chat). */
export const goneGrace = Duration.seconds(1)

/** Where this browser keeps the docked section it left open. */
export const openSectionKey = 'vltra.agents.section'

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

/** Shows a toast (`Toaster`, relayed to the root's `Toasts`); one with the same id is replaced. */
export class ShowToast extends Command.Service<ShowToast>()('toasts/ShowToast', {
  args: {
    id: Schema.String,
    type: ToastTypeSchema,
    title: Schema.String,
    description: Schema.optional(Schema.String),
    timeout: Schema.optional(Schema.Number)
  }
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster

      return toast => toaster.add(toast)
    })
  )
}

/** Closes a toast that shows. */
export class CloseToast extends Command.Service<CloseToast>()('toasts/CloseToast', {
  args: { id: Schema.String }
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster

      return ({ id }) => toaster.close(id)
    })
  )
}

/** The docked section a stored value names, if any. */
export const sectionOf = (value: string | undefined): AgentsSection | null =>
  agentsSections.find(section => section === value) ?? null

type KeyPayload = {
  readonly key: string
  readonly ctrl: boolean
  readonly meta: boolean
  readonly alt: boolean
  readonly editable: boolean
  readonly defaultPrevented: boolean
}

const fixedKeys = new Map<string, AgentsKey>([
  ['ArrowDown', 'down'],
  ['ArrowUp', 'up'],
  ['Enter', 'enter'],
  ['Escape', 'escape']
])

/**
 * The Agents tab's keys (`app/use-keys.ts`' rules, the user's keymap): none with a modifier or
 * already handled; while typing only Escape; Enter only on the cursor; the rest when they apply,
 * so a key that does nothing keeps its default.
 */
export const keyMessage = (
  keymap: Keymap,
  state: ShellState,
  payload: KeyPayload
): ShellMessage | undefined => {
  if (payload.defaultPrevented || payload.ctrl || payload.meta || payload.alt) return undefined

  const action = fixedKeys.get(payload.key) ?? actionForKey(keymap, payload.key)
  const digit = sessionDigit(payload.key)

  if (payload.editable && action !== 'escape') return undefined

  switch (action) {
    case 'down':
    case 'up':
    case 'filter':
      return ShellMessage.PressedKey({ key: action })
    case 'enter':
      return state.focused === undefined ? undefined : ShellMessage.PressedKey({ key: 'enter' })
    case 'escape':
      return state.selected === undefined ? undefined : ShellMessage.PressedKey({ key: 'escape' })
    case 'done':
      return doneTarget(state) === undefined ? undefined : ShellMessage.PressedKey({ key: 'done' })
    case 'snooze':
      return snoozeTarget(state) === undefined
        ? undefined
        : ShellMessage.PressedKey({ key: 'snooze' })
    default:
      return digit === undefined ? undefined : ShellMessage.PressedSessionKey({ index: digit })
  }
}

/** The cursor's row, else the open session's: `e` marks it done when finished. */
const doneTarget = (state: ShellState) =>
  [rowAtCursor(state), state.selectedRow].find(row => row !== undefined && canMarkDone(row))

/** The same for `s`: a finished one to snooze. */
const snoozeTarget = (state: ShellState) =>
  [rowAtCursor(state), state.selectedRow].find(row => row?.state === 'finished')

const rowAtCursor = (state: ShellState) =>
  state.focused?.kind === 'row' ? state.focused.item.row : undefined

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

const pressedKey = (plan: Plan, state: ShellState, key: AgentsKey): Plan => {
  switch (key) {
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
    case 'escape':
      return close(plan)
  }
}

/** A plan as an update slice: its Model, then its Commands (`applied(plan)($, message)`). */
const applied = (plan: Plan) => ShellDef.update($ => $.set(plan.model).run(...plan.commands))

// --- the component -------------------------------------------------------------------------------

const ShellView = ShellDef.view((h, model) => {
  const state = shellState(model, h.queries)
  const live = h.queries.live

  const counts =
    state.view === undefined || state.now === undefined
      ? undefined
      : countRows(Array.from(state.view.rows.values()), state.now)

  return h.div.class('flex min-h-dvh flex-col font-mono text-sm lg:h-dvh').children(
    VltraHeader(h, {
      route: model.route,
      counts: counts ?? noCounts,
      link: AsyncResult.isSuccess(live)
        ? linkStatus(live.waiting ? 'reconnecting' : 'live', live.value.connection)
        : linkStatus('reconnecting', { status: 'connecting', since: 0, failures: 0 })
    }),
    h.main
      .class('flex min-h-0 flex-1 flex-col max-lg:pb-[calc(3.5rem+env(safe-area-inset-bottom))]')
      .children(
        screenOf(model.route) === 'agents'
          ? AgentsTab(h, model, state)
          : h.div
              .attr('data-placeholder', screenOf(model.route))
              .class('text-muted-foreground flex flex-1 items-center justify-center p-8')
              .children(`${tabNames[screenOf(model.route)]} comes in a later slice.`)
      )
  )
})

const tabNames = {
  agents: 'Agents',
  projects: 'Projects',
  stats: 'Stats',
  settings: 'Settings'
} as const

const noCounts = countRows([], 0)

/**
 * The dashboard around the tab showing (DESIGN.md "Clients" → Web): the header (tabs, counts,
 * connection) and the tab, with what every tab shares: the live vltra and its optimistic
 * overrides (Done, Undo, Reopen, Snooze, Wake, each with its toast), the clock, the open session
 * (`?session=`) and, on Agents, its keys. Under the root's `Toasts`, so it posts to them.
 */
export const ShellNoDeps = ShellDef.make({
  init: $ => ({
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
    toasts: 0
  }),
  update: {
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        // A tab switch ends the entry Vltra pushed for the session (Back no longer closes it).
        pushedOn: pushed =>
          pushed === screenOf(route) && route.search.session !== undefined ? pushed : null,
        cursor: null
      }),
    ChangedLive: $ => {
      const selected = $.model.route.search.session

      const listed =
        selected !== undefined &&
        AsyncResult.isSuccess($.queries.live) &&
        $.queries.live.value.rows.has(selected)

      return listed && $.model.listedOpen !== selected
        ? $.evolve({ listedOpen: selected })
        : $.model
    },
    TickedClock: ($, { now }) => $.evolve({ now }),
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
    ClickedNewSession: $ => $.emit(ShellEvents.RequestedLauncher()),
    PickedProjectFilter: ($, { project }) =>
      $.evolve({ filterOpen: false }).run(
        replace(withProject($.model.route, project ?? undefined))
      ),
    RequestedOpenProjectFilter: $ => $.evolve({ filterOpen: true }),
    RequestedCloseProjectFilter: $ => $.evolve({ filterOpen: false }),
    PressedKey: ($, message) =>
      applied(pressedKey(planOf($.model), shellState($.model, $.queries), message.key))($, message),
    PressedSessionKey: ($, message) =>
      applied(goTo(planOf($.model), shellState($.model, $.queries), message.index))($, message),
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
      const undo = $.model.undos.get(message.id)

      if (undo === undefined) return $.model

      const undos = new Map($.model.undos)

      undos.delete(message.id)

      const plan = evolved(planOf($.model), { undos })

      return applied(runUndo(plan, shellState(plan.model, $.queries), undo))($, message)
    },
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

    return [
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
      onAgents($.model) &&
        $.model.snoozing === null &&
        !$.model.filterOpen &&
        HtmlSubscription.onDocument('keydown', payload => keyMessage(keymap, state, payload), {
          preventDefault: true
        })
    ]
  },
  view: ShellView
})

/**
 * The shell's Commands and queries over `services` (the browser's, or memory in tests), which it
 * also hands down (the session panel writes through `Sessions`).
 */
export const shellLayer = <E, R>(services: Layer.Layer<Sessions | Vltra, E, R>) =>
  Layer.mergeAll(
    WriteSession.layer,
    SaveOpenSection.layer,
    ShowToast.layer,
    CloseToast.layer,
    FollowVltra.layer,
    GetSettings.layer,
    GetLauncherList.layer
  ).pipe(Layer.provideMerge(services))

/** Over `/api/rpc` and the Vltra API (`main.ts` provides the platform under them). */
export const ShellLayer = shellLayer(Layer.mergeAll(Sessions.layerRpc, Vltra.layerBrowser))

export const Shell = ShellNoDeps.pipe(Component.provide(ShellLayer))
