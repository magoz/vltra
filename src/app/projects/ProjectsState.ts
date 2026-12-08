import type { LiveVltra } from '#domain/Board'
import { buildProjectList, defaultStage, findProjects, listedProjects } from '#domain/ProjectsView'
import type { ProjectList, ProjectSummary, WorktreeStage } from '#domain/ProjectsView'
import { donePage } from '#domain/ProjectActions'
import type { LauncherList } from '#domain/Vltra'
import type { ProjectDone } from './ProjectsModel.ts'

// What the Projects tab derives from the shell's Model, the live vltra and the launcher's list
// (the Next app's `projects-tab.tsx`): the list, its rows as they show, the project whose page
// shows. Pure.

export type ProjectsState = {
  readonly list: ProjectList
  /** A search's matches (flat), instead of the list. */
  readonly matches: ReadonlyArray<ProjectSummary> | undefined
  /** The quiet fold is open: asked, or the project in the URL is quiet. */
  readonly quietOpen: boolean
  /** The rows the keys step through, in order. */
  readonly rows: ReadonlyArray<ProjectSummary>
  /**
   * The project whose page shows: the URL's; on the desktop the first row without one, on the
   * phone none (the list shows).
   */
  readonly shown: ProjectSummary | undefined
}

type ProjectsModel = {
  readonly projectQuery: string
  readonly projectFinding: boolean
  readonly quietShown: boolean
  readonly phone: boolean
}

export const projectsState = (
  model: ProjectsModel,
  project: string | undefined,
  view: LiveVltra,
  launcherList: LauncherList | undefined,
  now: number
): ProjectsState => {
  const list = buildProjectList(view, launcherList, now)
  const all = [...list.active, ...list.quiet]
  const searching = (!model.phone || model.projectFinding) && model.projectQuery.trim() !== ''
  const matches = searching ? findProjects(list, model.projectQuery) : undefined

  // On the desktop a quiet project chosen (a link, a key) opens the fold, so the list shows it.
  const quietOpen =
    model.quietShown || (!model.phone && list.quiet.some(summary => summary.id === project))

  const rows = matches ?? listedProjects(list, quietOpen)
  const chosen = all.find(summary => summary.id === project)

  return {
    list,
    matches,
    quietOpen,
    rows,
    shown: model.phone ? chosen : (chosen ?? rows[0] ?? all[0])
  }
}

/** The worktree chip a project's page shows: the one chosen on it, else its default. */
export const stageOf = (
  stages: ReadonlyMap<string, WorktreeStage>,
  project: ProjectSummary
): WorktreeStage => stages.get(project.id) ?? defaultStage(project.counts)

/** The Done section of `project`'s page: as changed there, else open, unfiltered, one page. */
export const doneOf = (done: ProjectDone | null, project: string): ProjectDone =>
  done !== null && done.project === project
    ? done
    : { project, open: true, query: '', limit: donePage }

/** The row `delta` from the shown one in the list's order (the first when none shows there). */
export const steppedProject = (state: ProjectsState, delta: 1 | -1): ProjectSummary | undefined => {
  const index = state.rows.findIndex(summary => summary.id === state.shown?.id)

  return state.rows[index < 0 ? 0 : Math.max(0, Math.min(index + delta, state.rows.length - 1))]
}
