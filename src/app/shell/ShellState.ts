import { entriesOf, resolveCursor } from '#domain/AgentsCursor'
import type { Entry } from '#domain/AgentsCursor'
import {
  boardRow,
  buildAgentsList,
  sessionProjects,
  projectName,
  withOverrides
} from '#domain/Board'
import type { AgentsList, BoardRow, LiveVltra } from '#domain/Board'
import { doneTabs } from '#domain/ChatRoute'
import { resolveKeymap } from '#domain/Keymap'
import type { Keymap } from '#domain/Keymap'
import { defaultWakeTime, parseWakeTime } from '#domain/SnoozeTime'
import type { WakeTime } from '#domain/SnoozeTime'
import type { LauncherList, VltraRow, VltraSettings } from '#domain/Vltra'
import { AsyncResult } from 'effect/reactivity'
import { projectsState } from '../projects/ProjectsState.ts'
import type { ProjectsState } from '../projects/ProjectsState.ts'
import { projectOf, screenOf } from '../routes.ts'
import type { ShellModel } from './ShellModel.ts'

// What the shell derives from its Model and its queries: the live vltra with the optimistic
// overrides, the Agents list, the keys' entries and cursor. Pure: `update`, `view` and the
// subscriptions read the same.

export type ShellResults = {
  readonly live: AsyncResult.AsyncResult<LiveVltra, never>
  readonly settings: AsyncResult.AsyncResult<VltraSettings, unknown>
  readonly launcher: AsyncResult.AsyncResult<LauncherList, unknown>
}

export type ShellState = {
  /** The server's vltra (no overrides), once loaded. */
  readonly live: LiveVltra | undefined
  /** What the page shows: the server's vltra with the overrides. */
  readonly view: LiveVltra | undefined
  readonly now: number | undefined
  readonly keymap: Keymap
  readonly wakeTime: WakeTime
  readonly launcherList: LauncherList | undefined
  /** The Agents sidebar, as of `now`, narrowed to the filter. */
  readonly list: AgentsList | undefined
  readonly entries: ReadonlyArray<Entry>
  /** The cursor's entry index, or -1. */
  readonly cursorIndex: number
  readonly focused: Entry | undefined
  readonly selected: string | undefined
  readonly selectedRow: VltraRow | undefined
  readonly selectedItem: BoardRow | undefined
  /** The Projects tab's list and page, while it shows. */
  readonly projects: ProjectsState | undefined
}

const successOf = <A>(result: AsyncResult.AsyncResult<A, unknown>): A | undefined =>
  AsyncResult.isSuccess(result) ? result.value : undefined

export const shellState = (model: ShellModel, results: ShellResults): ShellState => {
  const live = successOf(results.live)
  const settings = successOf(results.settings)
  const view = live === undefined ? undefined : withOverrides(live, model.overrides)
  const now = model.now ?? undefined

  const list =
    view === undefined || now === undefined
      ? undefined
      : buildAgentsList(view, now, projectOf(model.route))

  const entries = list === undefined ? [] : entriesOf(list, model.openSection ?? undefined)
  const selected = model.route.search.session

  const cursor =
    model.cursor !== null && model.cursor.under === (selected ?? null)
      ? { key: model.cursor.key, index: model.cursor.index, under: selected }
      : undefined

  const cursorIndex = resolveCursor(entries, cursor)
  const selectedRow = selected === undefined ? undefined : view?.rows.get(selected)
  const storedWake = settings?.wakeTime === undefined ? undefined : parseWakeTime(settings.wakeTime)
  const launcherList = successOf(results.launcher)

  const projects =
    screenOf(model.route) !== 'projects' || view === undefined || now === undefined
      ? undefined
      : projectsState(model, projectOf(model.route), view, launcherList, now)

  return {
    live,
    view,
    now,
    keymap: resolveKeymap(settings?.keymap ?? {}),
    wakeTime: storedWake ?? defaultWakeTime,
    launcherList,
    list,
    entries,
    cursorIndex,
    focused: entries[cursorIndex],
    selected,
    selectedRow,
    selectedItem:
      selectedRow === undefined || view === undefined ? undefined : boardRow(view, selectedRow),
    projects
  }
}

/** Whether the Agents tab shows (its keys bind only then). */
export const onAgents = (model: ShellModel) => screenOf(model.route) === 'agents'

/** The project filter's choices: the projects with sessions, and the filtered one if gone. */
export const filterOptions = (view: LiveVltra, project: string | undefined) => {
  const projects = sessionProjects(view).map(item => ({ id: item.id, name: item.name }))

  return project === undefined || projects.some(item => item.id === project)
    ? projects
    : [...projects, { id: project, name: projectName(view, project) }]
}

/** Done sessions but the open one: their tabs leave the chat's tab strip. */
export const doneOtherThan = (view: LiveVltra, open: string) => doneTabs(view.rows, open)

/** The runs whose latest answer the phone's needs-you cards show: each finished one's. */
export const summaryArgs = (state: ShellState) =>
  (state.list?.needsYou ?? []).flatMap(({ row }) =>
    row.state === 'finished' && row.idle !== undefined
      ? [{ sessionID: row.id, idle: row.idle }]
      : []
  )
