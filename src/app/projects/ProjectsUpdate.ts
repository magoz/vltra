import { deleteBlocker, donePage } from '#domain/ProjectActions'
import { cleanupCandidates, localBranches, oldBranches, stageLines } from '#domain/ProjectsView'
import type { ProjectSummary } from '#domain/ProjectsView'
import { Command, Router } from 'effect/ui'
import { Html, HtmlCommand } from 'effect/ui/html'
import { AppRoute, dashboardTo, withProject } from '../routes.ts'
import type { DashboardRoute } from '../routes.ts'
import { ReloadLauncherList, ShowToast } from '../shell/ShellCommands.ts'
import { ShellDef } from '../shell/ShellDef.ts'
import type { ShellModel } from '../shell/ShellModel.ts'
import { shellState } from '../shell/ShellState.ts'
import type { ShellResults } from '../shell/ShellState.ts'
import {
  CleanUpOldBranches,
  CleanUpProject,
  DeleteLocalBranches,
  DeleteProjectSessions,
  RetireProjectWorktree,
  StartProjectSession
} from './Projects.ts'
import { checkKey } from './ProjectsModel.ts'
import type { ProjectDialog, ProjectDialogKind } from './ProjectsModel.ts'
import { branchGroups, doneOf, selectedBranches, steppedProject } from './ProjectsState.ts'

// The Projects tab's messages in the shell's `update` (`shell/Shell.ts` spreads them): the list
// and its keys, a project's page, its confirmations and their writes.

/** The desktop's `Find a project` (`/` puts the caret there, Enter and Escape leave it). */
export const ProjectSearch = Html.ref('ProjectSearch', 'input')

const replaceTo = (route: DashboardRoute) => Router.replace(AppRoute, route).pipe(Command.asNoop)

const pushTo = (route: DashboardRoute) => Router.push(AppRoute, route).pipe(Command.asNoop)

const goBack = () => Router.Back.make({}).pipe(Command.asNoop)

const focusSearch = () => HtmlCommand.focus(ProjectSearch, () => undefined).pipe(Command.asNoop)

const blurSearch = () => HtmlCommand.blur(ProjectSearch, () => undefined).pipe(Command.asNoop)

/** The page that shows, as of the shell's Model and queries. */
const shownOf = (model: ShellModel, queries: ShellResults): ProjectSummary | undefined =>
  shellState(model, queries).projects?.shown

/** The project `delta` rows away in the list (`j` / `k`, the arrows), selected in place. */
const stepTo = (model: ShellModel, queries: ShellResults, delta: 1 | -1) => {
  const projects = shellState(model, queries).projects
  const next = projects === undefined ? undefined : steppedProject(projects, delta)

  return next === undefined || next.id === model.route.search.project
    ? undefined
    : replaceTo(withProject(model.route, next.id))
}

/** Agents, filtered to the project (Open in Agents, `Enter`). */
const agentsFor = (model: ShellModel, project: string) =>
  pushTo(dashboardTo(model.route, 'agents', project))

const dialogFor = (
  project: ProjectSummary,
  kind: ProjectDialogKind,
  fields: Partial<Pick<ProjectDialog, 'directory' | 'stage'>> = {}
): ProjectDialog => ({
  kind,
  project: project.id,
  ...fields,
  unticked: new Set(),
  unfolded: new Set(),
  pending: false
})

/** The Projects tab's keys (desktop): `j` / `k` and the arrows, `/`, `Enter`. */
export const projectsKey = (
  model: ShellModel,
  queries: ShellResults,
  key: 'down' | 'up' | 'filter' | 'enter'
) => {
  switch (key) {
    case 'down':
    case 'up':
      return stepTo(model, queries, key === 'down' ? 1 : -1)
    case 'filter':
      return focusSearch()
    case 'enter': {
      const shown = shownOf(model, queries)

      return shown?.filed === true ? agentsFor(model, shown.id) : undefined
    }
  }
}

/** The write a confirmation runs, from what it shows now. */
const confirmed = (dialog: ProjectDialog, project: ProjectSummary) => {
  const ticked = (list: 'worktrees' | 'branches', key: string) =>
    !dialog.unticked.has(checkKey(list, key))

  switch (dialog.kind) {
    case 'menu':
      return undefined
    case 'delete':
      return DeleteProjectSessions.make({ project: project.id, name: project.name })
    case 'retire': {
      const line = project.worktrees.find(worktree => worktree.directory === dialog.directory)

      return line === undefined || project.projectID === undefined
        ? undefined
        : RetireProjectWorktree.make({
            projectID: project.projectID,
            directory: line.directory,
            name: line.name
          })
    }

    case 'cleanup':
    case 'retireAll': {
      const worktrees = (
        dialog.kind === 'cleanup'
          ? cleanupCandidates(project)
          : stageLines(project, dialog.stage ?? 'idle').filter(line => line.retirable)
      ).filter(line => ticked('worktrees', line.directory))

      const branches = (dialog.kind === 'cleanup' ? oldBranches(project) : []).filter(branch =>
        ticked('branches', branch.name)
      )

      return worktrees.length + branches.length === 0
        ? undefined
        : CleanUpProject.make({
            projectID: project.projectID ?? null,
            repo: project.directory ?? null,
            worktrees: worktrees.map(line => ({
              directory: line.directory,
              name: line.name,
              branch: line.worktree?.branch ?? null
            })),
            branches: branches.map(branch => branch.name)
          })
    }

    case 'local': {
      const branches = localBranches(project).filter(branch => ticked('branches', branch.name))

      return branches.length === 0 || project.directory === undefined
        ? undefined
        : DeleteLocalBranches.make({
            repo: project.directory,
            branches: branches.map(branch => ({ name: branch.name, tip: branch.tip }))
          })
    }
  }
}

const toggled = (set: ReadonlySet<string>, value: string): ReadonlySet<string> => {
  const next = new Set(set)

  if (!next.delete(value)) next.add(value)

  return next
}

export const projectsUpdate = {
  TypedProjectQuery: ShellDef.update('TypedProjectQuery', ($, { text }) =>
    $.evolve({ projectQuery: text })
  ),
  PressedProjectSearchKey: ShellDef.update('PressedProjectSearchKey', ($, { key }) => {
    switch (key) {
      case 'down':
      case 'up': {
        const step = stepTo($.model, $.queries, key === 'down' ? 1 : -1)

        return step === undefined ? $.model : $.set($.model).run(step)
      }

      case 'enter':
        return $.set($.model).run(blurSearch())
      case 'escape':
        return $.evolve({ projectQuery: '' }).run(blurSearch())
    }
  }),
  ClickedQuietProjects: ShellDef.update('ClickedQuietProjects', $ => {
    const open = shellState($.model, $.queries).projects?.quietOpen ?? $.model.quietShown

    return $.evolve({ quietShown: !open })
  }),
  ClickedProject: ShellDef.update('ClickedProject', ($, { project }) => {
    const { route } = $.model

    if ($.model.phone) {
      return $.evolve({ projectPushed: true }).run(pushTo(withProject(route, project)))
    }

    return route.search.project === project
      ? $.model
      : $.set($.model).run(replaceTo(withProject(route, project)))
  }),
  ClickedFindProjects: ShellDef.update('ClickedFindProjects', $ =>
    $.evolve({ projectFinding: true })
  ),
  ClickedStopFindingProjects: ShellDef.update('ClickedStopFindingProjects', $ =>
    $.evolve({ projectFinding: false, projectQuery: '' })
  ),
  RequestedCloseProject: ShellDef.update('RequestedCloseProject', $ =>
    $.evolve({ projectPushed: false }).run(
      $.model.projectPushed ? goBack() : replaceTo(withProject($.model.route, undefined))
    )
  ),
  ClickedProjectNewSession: ShellDef.update('ClickedProjectNewSession', ($, args) =>
    $.model.projectStarting
      ? $.model
      : $.evolve({ projectStarting: true }).run(StartProjectSession.make(args))
  ),
  ClickedProjectStage: ShellDef.update('ClickedProjectStage', ($, { project, stage }) =>
    $.evolve({ projectStages: stages => new Map(stages).set(project, stage) })
  ),
  ClickedProjectMenu: ShellDef.update('ClickedProjectMenu', $ => {
    const shown = shownOf($.model, $.queries)

    return shown === undefined ? $.model : $.evolve({ projectDialog: dialogFor(shown, 'menu') })
  }),
  PickedProjectMenu: ShellDef.update('PickedProjectMenu', ($, { value }) => {
    const shown = shownOf($.model, $.queries)

    if (shown === undefined) return $.evolve({ projectDialog: null })

    if (value === 'agents') {
      return shown.filed
        ? $.evolve({ projectDialog: null }).run(agentsFor($.model, shown.id))
        : $.model
    }

    return deleteBlocker(shown) === undefined
      ? $.evolve({ projectDialog: dialogFor(shown, 'delete') })
      : $.model
  }),
  ClickedRetireWorktree: ShellDef.update('ClickedRetireWorktree', ($, { directory }) => {
    const shown = shownOf($.model, $.queries)

    return shown === undefined
      ? $.model
      : $.evolve({ projectDialog: dialogFor(shown, 'retire', { directory }) })
  }),
  ClickedCleanUp: ShellDef.update('ClickedCleanUp', $ => {
    const shown = shownOf($.model, $.queries)

    return shown === undefined ? $.model : $.evolve({ projectDialog: dialogFor(shown, 'cleanup') })
  }),
  ClickedCleanUpOldBranches: ShellDef.update('ClickedCleanUpOldBranches', $ => {
    const list = shellState($.model, $.queries).launcherList
    const groups = list === undefined ? [] : branchGroups(list)

    return groups.length === 0 || $.model.projectDialog !== null
      ? $.model
      : $.evolve({
          projectDialog: {
            kind: 'allBranches',
            groups,
            unticked: new Set(),
            unfolded: new Set(),
            pending: false
          }
        })
  }),
  ClickedRetireAll: ShellDef.update('ClickedRetireAll', ($, { stage }) => {
    const shown = shownOf($.model, $.queries)

    return shown === undefined
      ? $.model
      : $.evolve({ projectDialog: dialogFor(shown, 'retireAll', { stage }) })
  }),
  ClickedDeleteLocalBranches: ShellDef.update('ClickedDeleteLocalBranches', $ => {
    const shown = shownOf($.model, $.queries)

    return shown === undefined ? $.model : $.evolve({ projectDialog: dialogFor(shown, 'local') })
  }),
  ToggledProjectCheck: ShellDef.update('ToggledProjectCheck', ($, { key }) =>
    $.evolve({
      projectDialog: dialog =>
        dialog === null || dialog.pending
          ? dialog
          : { ...dialog, unticked: toggled(dialog.unticked, key) }
    })
  ),
  UnfoldedProjectChecks: ShellDef.update('UnfoldedProjectChecks', ($, { list }) =>
    $.evolve({
      projectDialog: dialog =>
        dialog === null ? null : { ...dialog, unfolded: new Set([...dialog.unfolded, list]) }
    })
  ),
  RequestedCloseProjectMenu: ShellDef.update('RequestedCloseProjectMenu', $ =>
    $.evolve({ projectDialog: dialog => (dialog?.kind === 'menu' ? null : dialog) })
  ),
  RequestedCloseProjectDialog: ShellDef.update('RequestedCloseProjectDialog', $ =>
    $.evolve({ projectDialog: null })
  ),
  ConfirmedProjectDialog: ShellDef.update('ConfirmedProjectDialog', $ => {
    const dialog = $.model.projectDialog

    if (dialog === null || dialog.pending) return $.model

    if (dialog.kind === 'allBranches') {
      const groups = selectedBranches(dialog)

      return groups.length === 0
        ? $.model
        : $.evolve({ projectDialog: { ...dialog, pending: true } }).run(
            CleanUpOldBranches.make({ groups })
          )
    }

    const shown = shownOf($.model, $.queries)

    if (shown === undefined || shown.id !== dialog.project) return $.model

    const command = confirmed(dialog, shown)

    return command === undefined
      ? $.model
      : $.evolve({ projectDialog: { ...dialog, pending: true } }).run(command)
  }),
  FinishedProjectWrite: ShellDef.update('FinishedProjectWrite', ($, { text, ok }) =>
    $.evolve({
      projectDialog: dialog => (dialog?.pending === true ? null : dialog),
      toasts: toasts => toasts + 1
    }).run(
      ShowToast.make({
        id: `${ok ? 'project' : 'error'}:${$.model.toasts + 1}`,
        type: ok ? 'success' : 'error',
        title: text
      }),
      ReloadLauncherList.make({})
    )
  ),
  ClickedProjectDone: ShellDef.update('ClickedProjectDone', $ => {
    const shown = shownOf($.model, $.queries)

    if (shown === undefined) return $.model

    const done = doneOf($.model.projectDone, shown.id)

    return $.evolve({ projectDone: { ...done, open: !done.open } })
  }),
  TypedProjectDoneQuery: ShellDef.update('TypedProjectDoneQuery', ($, { text }) => {
    const shown = shownOf($.model, $.queries)

    return shown === undefined
      ? $.model
      : $.evolve({
          projectDone: { ...doneOf($.model.projectDone, shown.id), query: text, limit: donePage }
        })
  }),
  ClickedMoreProjectDone: ShellDef.update('ClickedMoreProjectDone', $ => {
    const shown = shownOf($.model, $.queries)

    if (shown === undefined) return $.model

    const done = doneOf($.model.projectDone, shown.id)

    return $.evolve({ projectDone: { ...done, limit: done.limit + donePage } })
  })
}
