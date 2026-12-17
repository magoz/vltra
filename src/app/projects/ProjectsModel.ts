import { worktreeStages } from '#domain/ProjectsView'
import { LeftoverBranch } from '#domain/Vltra'
import { Schema } from 'effect'

// The Projects tab's state in the shell's Model (`shell/ShellModel.ts`), apart so its fragments
// (`ProjectsTab.ts`, `ProjectPage.ts`) and Commands (`Projects.ts`) name it.

export const WorktreeStageSchema = Schema.Literals(worktreeStages)

/** What a project page's confirmation, menu or sheet is for. */
export const ProjectDialogKind = Schema.Literals([
  /** The `⋯`: the desktop's menu, the phone's sheet. */
  'menu',
  'delete',
  /** One worktree's Retire (`directory`). */
  'retire',
  /** Clean up: merged or closed worktrees, old branches. */
  'cleanup',
  /** Retire all under a stage's rows (`stage`: idle or review). */
  'retireAll',
  /** Branches only on this machine. */
  'local'
])

export type ProjectDialogKind = typeof ProjectDialogKind.Type

/**
 * The confirmation (or menu) that shows, for `project`: its checklists' unticked keys
 * (`checkKey`) and unfolded lists, and whether its write runs (`pending`).
 */
const checklistFields = {
  unticked: Schema.ReadonlySet(Schema.String),
  unfolded: Schema.ReadonlySet(Schema.String),
  pending: Schema.Boolean
}

export const ProjectDialogSchema = Schema.Struct({
  ...checklistFields,
  kind: ProjectDialogKind,
  project: Schema.String,
  directory: Schema.optional(Schema.String),
  stage: Schema.optional(Schema.Literals(['idle', 'review']))
})

export type ProjectDialog = typeof ProjectDialogSchema.Type

/** Freeze the list on open: a background refresh must never add ticked branches. */
const BranchCleanupSchema = Schema.Struct({
  ...checklistFields,
  kind: Schema.Literal('allBranches'),
  groups: Schema.Array(
    Schema.Struct({
      repo: Schema.String,
      name: Schema.String,
      branches: Schema.Array(LeftoverBranch)
    })
  )
})

export type BranchCleanup = typeof BranchCleanupSchema.Type

export type ProjectsDialog = ProjectDialog | BranchCleanup

/** A project page's Done section: open, its search, how many it shows. */
export const ProjectDoneSchema = Schema.Struct({
  project: Schema.String,
  open: Schema.Boolean,
  query: Schema.String,
  limit: Schema.Number
})

export type ProjectDone = typeof ProjectDoneSchema.Type

/** The checklists' lists (`unfolded`) and their rows' keys (`unticked`). */
export const checkLists = { worktrees: 'worktrees', branches: 'branches' } as const

export type CheckList = keyof typeof checkLists | `repo:${string}`

export const checkKey = (list: CheckList, key: string) => `${list}:${key}`

export const ProjectsFields = {
  /** The list's search (`Find a project`). */
  projectQuery: Schema.String,
  /** The phone's search shows (`Find`). */
  projectFinding: Schema.Boolean,
  /** The quiet projects' fold is open. */
  quietShown: Schema.Boolean,
  /** Each project page's worktree chip, for the page's life. */
  projectStages: Schema.ReadonlyMap(Schema.String, WorktreeStageSchema),
  /** The Done section of the page that shows, once changed. */
  projectDone: Schema.NullOr(ProjectDoneSchema),
  projectDialog: Schema.NullOr(Schema.Union([ProjectDialogSchema, BranchCleanupSchema])),
  /** A new session is starting from a project page (its button waits). */
  projectStarting: Schema.Boolean,
  /** The phone pushed the project's page: back returns to the list. */
  projectPushed: Schema.Boolean
}

/** The Projects tab as a page opens: nothing searched, folded or chosen. */
export const projectsInit = {
  projectQuery: '',
  projectFinding: false,
  quietShown: false,
  projectStages: new Map(),
  projectDone: null,
  projectDialog: null,
  projectStarting: false,
  projectPushed: false
} as const
